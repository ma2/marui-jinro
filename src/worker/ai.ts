// 人狼の回答を Claude API で作る（spec 5.3）。
// API キーは Workers の Secret（ANTHROPIC_API_KEY）から読む。コードには書かない。

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { LIMITS } from "../shared/protocol";

const AnswerSchema = z.object({
  answer: z.string().describe("お題に合う単語。ふつうの表記（漢字・カタカナ・ひらがな）で"),
  reading: z.string().describe("answer のよみがな（ひらがな）"),
  reason: z.string().describe("その単語を選んだ理由。参加者の口調で短く"),
});

export interface AiAnswer {
  answer: string;
  reason: string;
}

export interface AiEnv {
  ANTHROPIC_API_KEY: string;
  CLAUDE_MODEL: string;
  FAKE_AI?: string;
}

export async function generateWerewolfAnswer(
  env: AiEnv,
  condition: string,
  initial: string,
  genres: string[],
): Promise<AiAnswer> {
  // ローカル開発用: API を呼ばずに決まった回答を返す（.dev.vars で FAKE_AI=1）
  if (env.FAKE_AI === "1") {
    await new Promise((r) => setTimeout(r, 1500));
    return { answer: `${initial}ーず`, reason: `${condition}くて${genres[0]}っぽいから（テスト用の回答）` };
  }
  if (!env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 0 });

  const response = await client.beta.messages.parse({
    model: env.CLAUDE_MODEL,
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(AnswerSchema) },
    system:
      "あなたは連想ゲーム『丸いもので人狼』の参加者です。" +
      "お題「{条件}なもので\"{頭文字}\"」に対して、条件に当てはまり、よみがなが頭文字で始まる単語を 1 つ答え、その理由を書きます。" +
      "ほかの参加者は人間で、あなたの回答がコンピュータのものだと見抜こうとします。" +
      "人間が書きそうな自然な回答にしてください。ただし誰もが真っ先に思いつく定番すぎる単語は避けます。" +
      `回答は ${LIMITS.answerMax} 文字以内、理由は 60 文字程度で、くだけた話し言葉で書きます。`,
    messages: [
      {
        role: "user",
        content:
          `お題: ${condition}なもので"${initial}"\n` +
          `あなたが興味のあるジャンル: ${genres.join("、")}\n` +
          "興味のあるジャンルを、回答か理由のどちらかにさりげなく反映してください。",
      },
    ],
  });

  if (response.stop_reason === "refusal") {
    throw new Error(`Claude declined (${response.stop_details?.category ?? "unknown"})`);
  }
  const parsed = response.parsed_output;
  if (!parsed) throw new Error(`No structured output (stop_reason=${response.stop_reason})`);

  const answer = [...parsed.answer.trim()].slice(0, LIMITS.answerMax).join("");
  const reason = [...parsed.reason.trim()].slice(0, LIMITS.reasonMax).join("");
  if (!answer) throw new Error("Empty answer");
  return { answer, reason };
}
