import { AIExtractedProfile } from "../types";

type AIProvider = "openai" | "openrouter";

export class AIExtractorService {
    private apiKey: string;
    private model: string;
    private provider: AIProvider;

    constructor() {
        this.provider = resolveProvider();
        this.apiKey = resolveApiKey(this.provider);
        this.model = resolveModel(this.provider);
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

        const response = await fetch(getApiUrl(this.provider), {
            method: "POST",
            headers: buildHeaders(this.provider, this.apiKey),
            body: JSON.stringify(buildRequestBody(this.model, prompt))
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`${this.provider} request failed (${response.status}): ${errorText}`);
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

function resolveProvider(): AIProvider {
    const provider = (process.env.AI_PROVIDER || "openrouter").trim().toLowerCase();

    if (provider === "openai" || provider === "openrouter") {
        return provider;
    }

    throw new Error("Invalid AI_PROVIDER. Use 'openrouter' or 'openai'.");
}

function resolveApiKey(provider: AIProvider): string {
    const apiKey = (
        provider === "openai"
            ? process.env.OPENAI_API_KEY || ""
            : process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY || ""
    ).trim();

    if (!apiKey) {
        if (provider === "openai") {
            throw new Error("Missing OPENAI_API_KEY in ats-ai-backend/.env.");
        }

        throw new Error("Missing OPENROUTER_API_KEY or OPENAI_API_KEY in ats-ai-backend/.env.");
    }

    return apiKey;
}

function resolveModel(provider: AIProvider): string {
    const model = (
        provider === "openai"
            ? process.env.OPENAI_MODEL || "gpt-4o-mini"
            : process.env.OPENROUTER_MODEL || "openrouter/free"
    ).trim();

    if (!model) {
        throw new Error(`Missing model configuration for provider '${provider}'.`);
    }

    return model;
}

function getApiUrl(provider: AIProvider): string {
    return provider === "openai"
        ? "https://api.openai.com/v1/chat/completions"
        : "https://openrouter.ai/api/v1/chat/completions";
}

function buildHeaders(provider: AIProvider, apiKey: string): Record<string, string> {
    const headers: Record<string, string> = {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
    };

    if (provider === "openrouter") {
        headers["HTTP-Referer"] = "http://localhost:3000";
        headers["X-OpenRouter-Title"] = "ATS AI Backend";
    }

    return headers;
}

function buildRequestBody(model: string, prompt: string) {
    return {
        model,
        response_format: {
            type: "json_object"
        },
        messages: [
            {
                role: "user",
                content: prompt
            }
        ]
    };
}
