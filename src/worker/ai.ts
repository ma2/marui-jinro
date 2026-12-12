// Claude API で AI の回答・投票を作る（spec 5.3, 3.5）。
// API キーは Workers の Secret（ANTHROPIC_API_KEY）から読む。コードには書かない。

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { LIMITS } from "../shared/protocol";

export interface AiAnswer {
  answer: string;
  reason: string;
}

export interface AiEnv {
  ANTHROPIC_API_KEY: string;
  CLAUDE_MODEL: string;
  FAKE_AI?: string;
}

export interface Persona {
  name: string;
  genres: string[];
}

const GAME_RULES =
  "連想ゲーム『丸いもので人狼』では、お題「{条件}なもので\"{頭文字}\"」に対して、条件に当てはまり、よみがなが頭文字で始まる単語を 1 つ答え、その理由を書きます。";

const fakeDelay = () => new Promise((r) => setTimeout(r, 1500));
const clip = (text: string, max: number) => [...text.trim()].slice(0, max).join("");

/** 構造化出力で 1 回呼ぶ。拒否や出力なしは例外にする（呼び出し側で再試行する）。 */
async function ask<T extends z.ZodType>(env: AiEnv, schema: T, system: string, user: string): Promise<z.infer<T>> {
  if (!env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 0 });
  const response = await client.beta.messages.parse({
    model: env.CLAUDE_MODEL,
    max_tokens: 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(schema) },
    system,
    messages: [{ role: "user", content: user }],
  });
  if (response.stop_reason === "refusal") {
    throw new Error(`Claude declined (${response.stop_details?.category ?? "unknown"})`);
  }
  const parsed = response.parsed_output;
  if (!parsed) throw new Error(`No structured output (stop_reason=${response.stop_reason})`);
  return parsed as z.infer<T>;
}

// ---- 人狼の回答 ----------------------------------------------------------------

const AnswerSchema = z.object({
  answer: z.string().describe("お題に合う単語。ふつうの表記（漢字・カタカナ・ひらがな）で"),
  reading: z.string().describe("answer のよみがな（ひらがな）"),
  reason: z.string().describe("その単語を選んだ理由。参加者の口調で短く"),
});

export async function generateWerewolfAnswer(
  env: AiEnv,
  condition: string,
  initial: string,
  genres: string[],
): Promise<AiAnswer> {
  // ローカル開発用: API を呼ばずに決まった回答を返す（.dev.vars で FAKE_AI=1）
  if (env.FAKE_AI === "1") {
    await fakeDelay();
    return { answer: `${initial}ーず`, reason: `${condition}くて${genres[0]}っぽいから（テスト用の回答）` };
  }

  const parsed = await ask(
    env,
    AnswerSchema,
    "あなたはゲームの参加者です。" +
      GAME_RULES +
      "ほかの参加者は人間で、あなたの回答がコンピュータのものだと見抜こうとします。" +
      "人間が書きそうな自然な回答にしてください。ただし誰もが真っ先に思いつく定番すぎる単語は避けます。" +
      `回答は ${LIMITS.answerMax} 文字以内、理由は 60 文字程度で、くだけた話し言葉で書きます。`,
    `お題: ${condition}なもので"${initial}"\n` +
      `あなたが興味のあるジャンル: ${genres.join("、")}\n` +
      "興味のあるジャンルを、回答か理由のどちらかにさりげなく反映してください。",
  );

  const answer = clip(parsed.answer, LIMITS.answerMax);
  const reason = clip(parsed.reason, LIMITS.reasonMax);
  if (!answer) throw new Error("Empty answer");
  return { answer, reason };
}

// ---- 全員AIモード: 人間役の回答 -------------------------------------------------

const HumanAnswersSchema = z.object({
  answers: z
    .array(
      z.object({
        name: z.string().describe("参加者の名前（入力のとおり）"),
        answer: z.string().describe("その参加者の回答の単語"),
        reason: z.string().describe("その参加者が書く理由"),
      }),
    )
    .describe("参加者ごとの回答。入力の参加者全員ぶん、同じ順番で"),
});

/** 人間の参加者のふりをした回答を、参加者ごとに作る（1 回の呼び出しでまとめて）。 */
export async function generateHumanAnswers(
  env: AiEnv,
  condition: string,
  initial: string,
  personas: Persona[],
): Promise<AiAnswer[]> {
  if (env.FAKE_AI === "1") {
    await fakeDelay();
    return personas.map((p, i) => ({
      answer: `${initial}テスト${i + 1}`,
      reason: `${p.genres[0]}が好きだから（テスト用の回答）`,
    }));
  }

  const parsed = await ask(
    env,
    HumanAnswersSchema,
    "あなたは、ゲームに参加している何人かの人間を演じ分けます。" +
      GAME_RULES +
      "参加者はそれぞれ別々に考えるので、ほかの人の回答は知りません。" +
      "ふつうの人がその場で思いつきそうな回答にしてください。定番の単語を選ぶ人がいても構いません。" +
      "人によって考え方や口調を変え、興味のあるジャンルが回答や理由ににじむようにします。" +
      `回答は ${LIMITS.answerMax} 文字以内、理由は 20〜60 文字程度のくだけた話し言葉で書きます。`,
    `お題: ${condition}なもので"${initial}"\n参加者:\n` +
      personas.map((p) => `- ${p.name}（興味のあるジャンル: ${p.genres.join("、")}）`).join("\n"),
  );

  return personas.map((p, i) => {
    const a = parsed.answers.find((x) => x.name.trim() === p.name) ?? parsed.answers[i];
    const answer = a ? clip(a.answer, LIMITS.answerMax) : "";
    const reason = a ? clip(a.reason, LIMITS.reasonMax) : "";
    if (!answer || !reason) throw new Error(`Missing answer for ${p.name}`);
    return { answer, reason };
  });
}

// ---- 全員AIモード: 投票 ----------------------------------------------------------

export interface Voter extends Persona {
  /** 投票してよい回答の番号（0 始まり、entries の添字） */
  allowed: number[];
}

const VotesSchema = z.object({
  votes: z
    .array(
      z.object({
        name: z.string().describe("投票する参加者の名前（入力のとおり）"),
        choice: z.number().int().describe("投票する回答の番号"),
      }),
    )
    .describe("参加者ごとの投票。入力の参加者全員ぶん"),
});

/**
 * 参加者ごとに投票先を選ぶ。戻り値は名前 → entries の添字。
 * 投票できない番号や抜けがあればその参加者は含めない（呼び出し側で補う）。
 */
export async function chooseVotes(
  env: AiEnv,
  condition: string,
  initial: string,
  entries: AiAnswer[],
  voters: Voter[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (env.FAKE_AI === "1") {
    await fakeDelay();
    return out; // 呼び出し側がランダムに補う
  }

  const parsed = await ask(
    env,
    VotesSchema,
    "あなたは、ゲームに参加している何人かの人間を演じ分けて投票します。" +
      GAME_RULES +
      "回答のうち 1 つはコンピュータ（人狼）が書いたものです。" +
      "各参加者は「人狼（コンピュータ）が書いたものではなさそうで、いちばん面白い」と思う回答に 1 票入れます。" +
      "人狼の回答に投票すると減点されるので、コンピュータっぽい回答は避けます。" +
      "参加者ごとに好みが違うので、全員が同じ回答を選ぶとは限りません。" +
      "各参加者は、その参加者が投票できる番号の中から選びます。",
    `お題: ${condition}なもので"${initial}"\n回答一覧:\n` +
      entries.map((e, i) => `${i}. 「${e.answer}」 理由: ${e.reason}`).join("\n") +
      "\n\n参加者:\n" +
      voters
        .map((v) => `- ${v.name}（興味のあるジャンル: ${v.genres.join("、")}／投票できる番号: ${v.allowed.join(", ")}）`)
        .join("\n"),
  );

  for (const v of voters) {
    const choice = parsed.votes.find((x) => x.name.trim() === v.name)?.choice;
    if (choice !== undefined && v.allowed.includes(choice)) out.set(v.name, choice);
  }
  return out;
}
