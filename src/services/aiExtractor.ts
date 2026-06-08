import { AIExtractedProfile } from "../types";

export class AIExtractorService {
    private apiKey: string;
    private model: string;

    constructor(apiKey?: string) {
        const resolvedApiKey = (
            apiKey ||
            process.env.OPENROUTER_API_KEY ||
            process.env.OPENAI_API_KEY ||
            ""
        ).trim();

        if (!resolvedApiKey) {
            throw new Error(
                "Missing API key. Set OPENROUTER_API_KEY or OPENAI_API_KEY in ats-ai-backend/.env."
            );
        }

        this.apiKey = resolvedApiKey;
        this.model = (
            process.env.OPENROUTER_MODEL ||
            "openrouter/free"
        ).trim();
    }

    async extractProfile(text: string): Promise<AIExtractedProfile> {
        const prompt = `
                You are an AI that extracts structured applicant profile data from arbitrary web page text.

                Return ONLY valid JSON.

                If a field is not present, return an empty string for string fields and an empty array for list fields.

                Standard fields:
                - name
                - emails
                - phoneNumbers
                - dateOfBirth
                - nationalities
                - countriesOfResidence

                Extract:

                {
                "name": "",
                "emails": [],
                "phoneNumbers": [],
                "dateOfBirth": "",
                "nationalities": [],
                "countriesOfResidence": []
                }

                Profile Text:
                -----------------
                ${text}
                -----------------
        `;

        const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${this.apiKey}`,
                "Content-Type": "application/json",
                "HTTP-Referer": "http://localhost:3000",
                "X-OpenRouter-Title": "ATS AI Backend"
            },
            body: JSON.stringify({
                model: this.model,
                response_format: {
                    type: "json_object"
                },
                messages: [
                    {
                        role: "user",
                        content: prompt
                    }
                ]
            })
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`OpenRouter request failed (${response.status}): ${errorText}`);
        }

        const completion = await response.json() as {
            choices?: Array<{
                message?: {
                    content?: string | Array<{ type?: string; text?: string }>;
                };
            }>;
        };
        const rawContent = completion.choices?.[0]?.message?.content;
        const content = Array.isArray(rawContent)
            ? rawContent
                .filter((item) => item.type === "text" && item.text)
                .map((item) => item.text)
                .join("\n")
            : rawContent;

        if (!content) {
            throw new Error("AI returned empty response");
        }

        try {
            return JSON.parse(stripCodeFence(content));
        } catch (err) {
            console.error("AI returned invalid JSON:", content);
            throw new Error("Invalid AI response format");
        }
    }
}

function stripCodeFence(content: string): string {
    return content
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/\s*```$/, "")
        .trim();
}
