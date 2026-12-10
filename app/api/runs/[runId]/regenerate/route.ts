import type { NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasCurrentConsent } from "@/lib/consent";
import { runGate } from "@/lib/run-gate";
import { getTool } from "@/lib/tools/registry";
import { getOutputSchema } from "@/lib/tools/schemas";
import { buildContext, buildSystemInstruction } from "@/lib/tools/generate-prompt";
import { zodToJsonSchema } from "@/lib/ai/schema";
import { getClient, runWithApiKey } from "@/lib/ai/gemini";
import { parseOutputLanguage, runWithOutputLanguage } from "@/lib/ai/output-language";
import { getUserApiKeys } from "@/lib/api-keys";
import { getMembership } from "@/lib/membership";
import { decideRunAccess } from "@/lib/run-access";
import { FREE_OWN_KEY, MEMBER_API_KEYS, SAAS } from "@/lib/site/access";
import { isHost } from "@/lib/platform-access-server";
import { reserveCredits, releaseUnattachedReservation, settleGenerationCredits } from "@/lib/credits";
import { runLimiter, checkRateLimit } from "@/lib/rate-limit";
import { checkSpend } from "@/lib/spend-guard";
import { regenerateCost, regeneratableSections, versionTitle } from "@/lib/projects/regenerate";
import { writeRunFacts } from "@/lib/projects/server";
import { parseDocument } from "@/lib/agents/core/document";
import { routeRevision } from "@/lib/agents/core/revise-request";
import { reviseDocument } from "@/lib/agents/specs/doc-revise";

const OWN_KEY_REQUIRED = "Gemini API 키를 먼저 등록해주세요 → /account/api-key";

// Rewrite one part of a finished result (POST { section, instruction }).
// The model gets the original input, the whole current result (so the
// new part stays consistent) and the member's instruction, and answers
// against that part's own schema. The result is a new run whose parent is
// this one — the original stays as it was, so versions can be compared.

export const maxDuration = 300;

export async function POST(request: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: "로그인이 필요합니다" }, { status: 401 });
  if (!hasCurrentConsent(user.app_metadata)) return Response.json({ error: "서비스 이용 동의가 필요합니다", code: "consent_required" }, { status: 403 });
  const rate = await checkRateLimit(runLimiter, user.id);
  if (!rate.ok) return Response.json({ error: "요청이 너무 잦습니다. 잠시 후 다시 시도해주세요." }, { status: 429 });

  const body = (await request.json().catch(() => ({}))) as { section?: unknown; instruction?: unknown };
  const section = typeof body.section === "string" ? body.section : "";
  const instruction = typeof body.instruction === "string" ? body.instruction.trim().slice(0, 500) : "";
  if (!instruction) return Response.json({ error: "어떻게 바꿀지 적어 주세요" }, { status: 400 });

  const { data: run } = await supabase
    .from("generations")
    .select("id, tool_id, status, input, output, sources, project_id, title")
    .eq("id", runId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!run || run.status !== "done" || !run.tool_id) return Response.json({ error: "결과를 찾을 수 없습니다" }, { status: 404 });
  const gated = await runGate(run.tool_id, user.email);
  if (gated) return gated;
  const manifest = getTool(run.tool_id);
  // A document-agent result: the change is routed to the smallest edit (lib/agents/specs/doc-revise.ts).
  const document = parseDocument((run.output as Record<string, unknown> | null)?.document);
  if (manifest && document && (section === "document" || section.startsWith("doc:"))) {
    return reviseDocumentRun({ user: { id: user.id, email: user.email ?? null }, run, manifest, document, section, instruction });
  }
  const schema = getOutputSchema(run.tool_id);
  const shape = (schema as unknown as { shape?: Record<string, z.ZodType> } | undefined)?.shape;
  if (!manifest || manifest.retired || !shape || !shape[section] || !regeneratableSections(run.tool_id, run.output).includes(section)) {
    return Response.json({ error: "이 부분은 따로 다시 만들 수 없어요" }, { status: 400 });
  }

  const [keys, membership] = await Promise.all([MEMBER_API_KEYS ? getUserApiKeys("google", { excludeBroken: true }) : Promise.resolve([]), getMembership()]);
  // Same rule as a run (lib/run-access.ts), at a quarter of the tool's credits.
  const team = await isHost(user.email);
  const access = decideRunAccess({ saas: SAAS, provider: "google", team, plan: membership.plan, estimatedCredits: regenerateCost(manifest.estimatedCredits), ownKeyError: !SAAS && !keys.length && !team ? OWN_KEY_REQUIRED : null, hasUsableKey: keys.length > 0, freeOwnKey: FREE_OWN_KEY });
  if (!access.ok) return Response.json({ error: access.error, code: access.code }, { status: access.status });
  const cost = access.cost;
  // Only a run on the member's own key uses it (Plus and Pro stay on the platform key).
  const ownKeys = access.ownKey ? keys : [];
  const usesPlatformKey = ownKeys.length === 0;
  const spend = await checkSpend(user.id, usesPlatformKey ? regenerateCost(manifest.estimatedCredits) : 0, usesPlatformKey);
  if (!spend.ok) return Response.json({ error: spend.message }, { status: 429 });
  const reservation = cost > 0 ? await reserveCredits(user.id, cost) : ({ ok: true } as const);
  if (!reservation.ok) {
    const insufficient = reservation.error.includes("insufficient_credits");
    return Response.json({ error: insufficient ? "크레딧이 부족해요 — 멤버십에서 플랜을 연장하거나 프로로 바꿀 수 있어요" : "크레딧 확인 실패", ...(insufficient ? { code: "insufficient_credits" } : {}) }, { status: insufficient ? 402 : 500 });
  }

  const output = run.output as Record<string, unknown>;
  const input = Object.fromEntries(Object.entries((run.input ?? {}) as Record<string, unknown>).filter(([k]) => !k.startsWith("_")));
  const current = Object.fromEntries(Object.entries(output).filter(([k]) => !["agent", "_agent", "request_brief", "creative_direction"].includes(k)));
  const partSchema = z.object({ [section]: shape[section] });

  const call = async () => {
    const res = await getClient().models.generateContent({
      model: manifest.model,
      contents: [
        {
          role: "user",
          parts: [
            {
              text: [
                `[원래 요청]\n${buildContext(manifest, input, null)}`,
                `[현재 결과 전체]\n${JSON.stringify(current).slice(0, 40_000)}`,
                `[다시 쓸 부분] ${section}`,
                `[요청한 변경] ${instruction}`,
                "규칙: 이 부분만 다시 쓰고, 결과의 다른 부분과 모순되지 않게 하세요. 원래 요청과 현재 결과에 없는 사실(가격, 수치, 후기, 이름)을 새로 지어내지 마세요. 응답은 이 부분 하나만 담은 JSON입니다.",
              ].join("\n\n"),
            },
          ],
        },
      ],
      config: {
        systemInstruction: buildSystemInstruction(manifest),
        responseMimeType: "application/json",
        responseJsonSchema: zodToJsonSchema(partSchema),
        maxOutputTokens: 16_384,
      },
    });
    const parsed = partSchema.safeParse(JSON.parse(res.text ?? ""));
    if (!parsed.success) throw new Error("새 결과가 형식에 맞지 않았습니다");
    return { value: (parsed.data as Record<string, unknown>)[section], usage: res.usageMetadata };
  };

  let result: Awaited<ReturnType<typeof call>>;
  try {
    result = await runWithOutputLanguage(parseOutputLanguage((run.input as Record<string, unknown> | null)?._output_lang), () => (ownKeys.length ? runWithApiKey(ownKeys, call) : call()));
  } catch (err) {
    if (cost > 0) await releaseUnattachedReservation(user.id, cost);
    console.warn("regenerate failed", (err as Error).message);
    return Response.json({ error: cost > 0 ? "다시 만들지 못했어요. 크레딧은 돌려드렸어요." : "다시 만들지 못했어요. 잠시 후 다시 시도해 주세요." }, { status: 502 });
  }

  const nextOutput = { ...output, [section]: result.value, agent: { ...((output.agent as object) ?? {}), regenerated: { section, instruction } } };
  const admin = createAdminClient();
  const { data: created, error } = await admin
    .from("generations")
    .insert({
      user_id: user.id,
      kind: "generate",
      tool_id: run.tool_id,
      input: run.input,
      output: nextOutput,
      sources: run.sources ?? [],
      status: "done",
      credits_reserved: cost,
      provider: "google",
      parent_run_id: run.id,
      project_id: run.project_id,
      title: versionTitle(run.title),
      input_tokens: result.usage?.promptTokenCount ?? null,
      output_tokens: result.usage?.candidatesTokenCount ?? null,
    })
    .select("id")
    .single();
  if (error || !created) {
    if (cost > 0) await releaseUnattachedReservation(user.id, cost);
    return Response.json({ error: "새 버전을 저장하지 못했습니다" }, { status: 500 });
  }
  if (cost > 0) await settleGenerationCredits(created.id, cost);
  await writeRunFacts(admin, { runId: created.id, userId: user.id, toolId: run.tool_id, input, output: nextOutput });
  return Response.json({ runId: created.id });
}


/** Follow-up on a document: design-only and image-removal edits are free (no model call); the rest is charged like any partial redo. */
async function reviseDocumentRun(opts: {
  user: { id: string; email: string | null };
  run: { id: string; tool_id: string; input: unknown; output: unknown; sources: unknown; project_id: string | null; title: string | null };
  manifest: NonNullable<ReturnType<typeof getTool>>;
  document: NonNullable<ReturnType<typeof parseDocument>>;
  section: string;
  instruction: string;
}): Promise<Response> {
  const { user, run, manifest, document, section, instruction } = opts;
  const route = section.startsWith("doc:") ? null : routeRevision(instruction, document);
  const free = route?.kind === "design" || (route?.kind === "visuals" && !route.moreDiagrams);
  if (route?.kind === "unknown") return Response.json({ error: "어느 섹션을 바꿀지 골라 주세요. (디자인만 바꾸기, 이미지·도표 조정은 그대로 적으면 돼요)" }, { status: 400 });

  const [keys, membership] = await Promise.all([MEMBER_API_KEYS ? getUserApiKeys("google", { excludeBroken: true }) : Promise.resolve([]), getMembership()]);
  // A design-only change calls no model; everything else follows the run rule (lib/run-access.ts).
  const team = await isHost(user.email);
  let cost = 0;
  // Only a run on the member's own key uses it (Plus and Pro stay on the platform key).
  let ownKeys: string[] = [];
  if (route?.kind !== "design") {
    const access = decideRunAccess({ saas: SAAS, provider: "google", team, plan: membership.plan, estimatedCredits: free ? 0 : regenerateCost(manifest.estimatedCredits), ownKeyError: !SAAS && !keys.length && !team ? OWN_KEY_REQUIRED : null, hasUsableKey: keys.length > 0, freeOwnKey: FREE_OWN_KEY });
    if (!access.ok) return Response.json({ error: access.error, code: access.code }, { status: access.status });
    cost = access.cost;
    if (access.ownKey) ownKeys = keys;
  }
  if (!free) {
    const usesPlatformKey = ownKeys.length === 0;
    const spend = await checkSpend(user.id, usesPlatformKey ? regenerateCost(manifest.estimatedCredits) : 0, usesPlatformKey);
    if (!spend.ok) return Response.json({ error: spend.message }, { status: 429 });
  }
  const reservation = cost > 0 ? await reserveCredits(user.id, cost) : ({ ok: true } as const);
  if (!reservation.ok) {
    const insufficient = reservation.error.includes("insufficient_credits");
    return Response.json({ error: insufficient ? "크레딧이 부족해요 — 멤버십에서 플랜을 연장하거나 프로로 바꿀 수 있어요" : "크레딧 확인 실패", ...(insufficient ? { code: "insufficient_credits" } : {}) }, { status: insufficient ? 402 : 500 });
  }
  const output = run.output as Record<string, unknown>;
  const report = output.work_report as { contractText?: string } | undefined;
  const input = Object.fromEntries(Object.entries((run.input ?? {}) as Record<string, unknown>).filter(([k]) => !k.startsWith("_")));
  const go = () => reviseDocument({ doc: document, instruction, target: section, contractText: report?.contractText ?? "", requestText: buildContext(manifest, input, null), signal: AbortSignal.timeout(280_000) });
  let result: Awaited<ReturnType<typeof go>>;
  try {
    result = await runWithOutputLanguage(parseOutputLanguage((run.input as Record<string, unknown> | null)?._output_lang), () => (ownKeys.length ? runWithApiKey(ownKeys, go) : go()));
  } catch (err) {
    console.warn("document revise failed", (err as Error).message);
    result = { ok: false, status: 502, error: cost > 0 ? "다시 만들지 못했어요. 크레딧은 돌려드렸어요." : "다시 만들지 못했어요. 잠시 후 다시 시도해 주세요." };
  }
  if (!result.ok) {
    if (cost > 0) await releaseUnattachedReservation(user.id, cost);
    return Response.json({ error: result.error }, { status: result.status });
  }
  const nextOutput = { ...output, document: result.doc, agent: { ...((output.agent as object) ?? {}), regenerated: { section, instruction, note: result.note, changed: result.changed } } };
  const admin = createAdminClient();
  const { data: created, error } = await admin
    .from("generations")
    .insert({
      user_id: user.id,
      kind: "generate",
      tool_id: run.tool_id,
      input: run.input,
      output: nextOutput,
      sources: run.sources ?? [],
      status: "done",
      credits_reserved: cost,
      provider: "google",
      parent_run_id: run.id,
      project_id: run.project_id,
      title: versionTitle(run.title),
      input_tokens: result.usage.inputTokens ?? null,
      output_tokens: result.usage.outputTokens ?? null,
    })
    .select("id")
    .single();
  if (error || !created) {
    if (cost > 0) await releaseUnattachedReservation(user.id, cost);
    return Response.json({ error: "새 버전을 저장하지 못했습니다" }, { status: 500 });
  }
  if (cost > 0) await settleGenerationCredits(created.id, cost);
  return Response.json({ runId: created.id, note: result.note });
}
