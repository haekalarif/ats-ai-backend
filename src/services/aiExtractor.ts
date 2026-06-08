import { AIExtractedProfile } from "../types";

type AIProvider = "gemini" | "openai" | "openrouter";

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
                Extract only values that clearly belong to the profile owner.
                Ignore dropdown options, autocomplete suggestions, filter values, menus, navigation items, recommended values, and any unselected country names.
                For countriesOfResidence, include only the applicant's current residence explicitly shown on the page.
                Do not include countries that appear only as selectable options or examples.
                If the current residence is ambiguous, return an empty array instead of guessing.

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

        const response = await fetch(getApiUrl(this.provider, this.model, this.apiKey), {
            method: "POST",
            headers: buildHeaders(this.provider, this.apiKey),
            body: JSON.stringify(buildRequestBody(this.provider, this.model, prompt))
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`${this.provider} request failed (${response.status}): ${errorText}`);
        }

        const completion = await response.json() as GeminiCompletionResponse | OpenAICompatibleResponse;
        const content = extractTextContent(this.provider, completion);

        if (!content) {
            throw new Error("AI returned empty response");
        }

        try {
            return normalizeExtractedProfile(JSON.parse(stripCodeFence(content)) as AIExtractedProfile);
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

    if (provider === "gemini" || provider === "openai" || provider === "openrouter") {
        return provider;
    }

    throw new Error("Invalid AI_PROVIDER. Use 'openrouter', 'openai', or 'gemini'.");
}

function resolveApiKey(provider: AIProvider): string {
    const apiKey = (
        provider === "gemini"
            ? process.env.GEMINI_API_KEY || ""
            : provider === "openai"
                ? process.env.OPENAI_API_KEY || ""
                : process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY || ""
    ).trim();

    if (!apiKey) {
        if (provider === "gemini") {
            throw new Error("Missing GEMINI_API_KEY in ats-ai-backend/.env.");
        }

        if (provider === "openai") {
            throw new Error("Missing OPENAI_API_KEY in ats-ai-backend/.env.");
        }

        throw new Error("Missing OPENROUTER_API_KEY or OPENAI_API_KEY in ats-ai-backend/.env.");
    }

    return apiKey;
}

function resolveModel(provider: AIProvider): string {
    const model = (
        provider === "gemini"
            ? process.env.GEMINI_MODEL || "gemini-2.5-flash-lite"
            : provider === "openai"
                ? process.env.OPENAI_MODEL || "gpt-4o-mini"
                : process.env.OPENROUTER_MODEL || "openrouter/free"
    ).trim();

    if (!model) {
        throw new Error(`Missing model configuration for provider '${provider}'.`);
    }

    return model;
}

function getApiUrl(provider: AIProvider, model: string, apiKey: string): string {
    if (provider === "gemini") {
        const encodedApiKey = encodeURIComponent(apiKey);
        return `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodedApiKey}`;
    }

    return provider === "openai"
        ? "https://api.openai.com/v1/chat/completions"
        : "https://openrouter.ai/api/v1/chat/completions";
}

function buildHeaders(provider: AIProvider, apiKey: string): Record<string, string> {
    const headers: Record<string, string> = {
        "Content-Type": "application/json"
    };

    if (provider === "gemini") {
        return headers;
    }

    headers.Authorization = `Bearer ${apiKey}`;

    if (provider === "openrouter") {
        headers["HTTP-Referer"] = "http://localhost:3000";
        headers["X-OpenRouter-Title"] = "ATS AI Backend";
    }

    return headers;
}

function buildRequestBody(provider: AIProvider, model: string, prompt: string) {
    if (provider === "gemini") {
        return {
            contents: [
                {
                    parts: [
                        {
                            text: prompt
                        }
                    ]
                }
            ],
            generationConfig: {
                responseMimeType: "application/json",
                responseJsonSchema: buildProfileJsonSchema()
            }
        };
    }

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

function extractTextContent(
    provider: AIProvider,
    completion: GeminiCompletionResponse | OpenAICompatibleResponse
): string {
    if (provider === "gemini") {
        const geminiResponse = completion as GeminiCompletionResponse;
        const parts = geminiResponse.candidates?.[0]?.content?.parts ?? [];
        return parts
            .map((part) => part.text || "")
            .join("\n")
            .trim();
    }

    const openAIResponse = completion as OpenAICompatibleResponse;
    const rawContent = openAIResponse.choices?.[0]?.message?.content;
    return Array.isArray(rawContent)
        ? rawContent
            .filter((item) => item.type === "text" && item.text)
            .map((item) => item.text)
            .join("\n")
        : rawContent || "";
}

function buildProfileJsonSchema() {
    return {
        type: "object",
        properties: {
            name: {
                type: "string",
                description: "Full name of the applicant."
            },
            emails: {
                type: "array",
                description: "List of applicant email addresses found in the text.",
                items: {
                    type: "string"
                }
            },
            phoneNumbers: {
                type: "array",
                description: "List of applicant phone numbers found in the text.",
                items: {
                    type: "string"
                }
            },
            dateOfBirth: {
                type: "string",
                description: "Applicant date of birth if present, otherwise empty string."
            },
            nationalities: {
                type: "array",
                description: "List of applicant nationalities.",
                items: {
                    type: "string"
                }
            },
            countriesOfResidence: {
                type: "array",
                description: "List of countries where the applicant currently resides.",
                items: {
                    type: "string"
                }
            }
        },
        required: [
            "name",
            "emails",
            "phoneNumbers",
            "dateOfBirth",
            "nationalities",
            "countriesOfResidence"
        ]
    };
}

interface OpenAICompatibleResponse {
    choices?: Array<{
        message?: {
            content?: string | Array<{ type?: string; text?: string }>;
        };
    }>;
}

interface GeminiCompletionResponse {
    candidates?: Array<{
        content?: {
            parts?: Array<{
                text?: string;
            }>;
        };
    }>;
}

function normalizeExtractedProfile(data: AIExtractedProfile): AIExtractedProfile {
    return {
        name: (data.name || "").trim(),
        emails: normalizeStringList(data.emails),
        phoneNumbers: normalizeStringList(data.phoneNumbers),
        dateOfBirth: (data.dateOfBirth || "").trim(),
        nationalities: normalizeStringList(data.nationalities),
        countriesOfResidence: normalizeStringList(data.countriesOfResidence)
    };
}

function normalizeStringList(values: string[] | undefined): string[] {
    if (!Array.isArray(values)) {
        return [];
    }

    const seen = new Set<string>();

    return values
        .map((value) => (typeof value === "string" ? value.trim() : ""))
        .filter((value) => value.length > 0)
        .filter((value) => {
            const normalized = value.toLocaleLowerCase();

            if (seen.has(normalized)) {
                return false;
            }

            seen.add(normalized);
            return true;
        });
}
