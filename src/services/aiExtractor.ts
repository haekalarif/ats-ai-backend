import { AIExtractedProfile, PartialExtractedProfile } from "../types";

type AIProvider = "gemini" | "openai" | "openrouter";
type ExtractionMode = "ai" | "local";

interface ExtractProfileInput {
    text: string;
    title?: string;
    url?: string;
    structuredData?: PartialExtractedProfile;
}

export class AIExtractorService {
    private apiKey: string | null;
    private model: string | null;
    private provider: AIProvider | null;
    private mode: ExtractionMode;

    constructor() {
        this.mode = resolveExtractionMode();

        if (this.mode === "local") {
            this.provider = null;
            this.apiKey = null;
            this.model = null;
            return;
        }

        this.provider = resolveProvider();
        this.apiKey = resolveApiKey(this.provider);
        this.model = resolveModel(this.provider);
    }

    async extractProfile(input: ExtractProfileInput): Promise<AIExtractedProfile> {
        if (this.mode === "local") {
            return extractProfileLocally(input);
        }

        const text = input.text;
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

        const response = await fetch(getApiUrl(this.provider!, this.model!, this.apiKey!), {
            method: "POST",
            headers: buildHeaders(this.provider!, this.apiKey!),
            body: JSON.stringify(buildRequestBody(this.provider!, this.model!, prompt))
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`${this.provider!} request failed (${response.status}): ${errorText}`);
        }

        const completion = await response.json() as GeminiCompletionResponse | OpenAICompatibleResponse;
        const content = extractTextContent(this.provider!, completion);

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

function resolveExtractionMode(): ExtractionMode {
    const mode = (process.env.EXTRACTION_MODE || "ai").trim().toLowerCase();

    if (mode === "ai" || mode === "local") {
        return mode;
    }

    throw new Error("Invalid EXTRACTION_MODE. Use 'ai' or 'local'.");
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

function extractProfileLocally(input: ExtractProfileInput): AIExtractedProfile {
    const lines = getMeaningfulLines(input.text);
    const structuredData = normalizePartialProfile(input.structuredData);
    const hostname = getHostname(input.url || "");
    const isDomainSpecificExtraction = Boolean(
        structuredData && (hostname.includes("jobstreet") || hostname.includes("linkedin"))
    );

    return normalizeExtractedProfile({
        name: pickStructuredString(
            structuredData,
            "name",
            isDomainSpecificExtraction
                ? extractNameFromTitleOrUrl(input.title || "", input.url || "")
                : extractName(lines, input.title || "", input.url || ""),
            true
        ),
        emails: pickStructuredList(structuredData, "emails", extractEmails(input.text), true),
        phoneNumbers: pickStructuredList(
            structuredData,
            "phoneNumbers",
            isDomainSpecificExtraction ? [] : extractPhoneNumbers(lines, input.text),
            false
        ),
        dateOfBirth: pickStructuredString(
            structuredData,
            "dateOfBirth",
            isDomainSpecificExtraction ? "" : extractDateOfBirth(lines, input.text),
            false
        ),
        nationalities: pickStructuredList(
            structuredData,
            "nationalities",
            isDomainSpecificExtraction ? [] : extractNationalities(lines),
            false
        ),
        countriesOfResidence: pickStructuredList(
            structuredData,
            "countriesOfResidence",
            isDomainSpecificExtraction ? [] : extractCountriesOfResidence(lines),
            false
        )
    });
}

function normalizePartialProfile(data?: PartialExtractedProfile): PartialExtractedProfile {
    if (!data) {
        return {};
    }

    return {
        name: typeof data.name === "string" ? cleanExtractedValue(data.name) : undefined,
        emails: Array.isArray(data.emails) ? normalizeStringList(data.emails) : undefined,
        phoneNumbers: Array.isArray(data.phoneNumbers) ? normalizeStringList(data.phoneNumbers) : undefined,
        dateOfBirth: typeof data.dateOfBirth === "string" ? cleanExtractedValue(data.dateOfBirth) : undefined,
        nationalities: Array.isArray(data.nationalities) ? normalizeStringList(data.nationalities) : undefined,
        countriesOfResidence: Array.isArray(data.countriesOfResidence)
            ? normalizeStringList(data.countriesOfResidence)
            : undefined
    };
}

function pickStructuredString<T extends keyof PartialExtractedProfile>(
    data: PartialExtractedProfile,
    key: T,
    fallback: string,
    treatEmptyAsMissing: boolean
): string {
    const value = data[key];
    if (typeof value !== "string") {
        return fallback;
    }

    if (treatEmptyAsMissing && value.length === 0) {
        return fallback;
    }

    return value;
}

function pickStructuredList<T extends keyof PartialExtractedProfile>(
    data: PartialExtractedProfile,
    key: T,
    fallback: string[],
    treatEmptyAsMissing: boolean
): string[] {
    const value = data[key];
    if (!Array.isArray(value)) {
        return fallback;
    }

    if (treatEmptyAsMissing && value.length === 0) {
        return fallback;
    }

    return value;
}

function getHostname(url: string): string {
    try {
        return new URL(url).hostname.toLowerCase();
    } catch {
        return "";
    }
}

function getMeaningfulLines(text: string): string[] {
    return text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
}

function extractEmails(text: string): string[] {
    const matches = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
    return normalizeStringList(matches);
}

function extractPhoneNumbers(lines: string[], text: string): string[] {
    const labeledValue = extractValueByLabels(lines, [
        "phone",
        "phone number",
        "mobile",
        "mobile number",
        "telephone",
        "telepon",
        "nomor hp",
        "nomor handphone"
    ]);

    const labeledMatches = labeledValue.match(/(?:\+?\d[\d\s().-]{7,}\d)/g) || [];
    if (labeledMatches.length > 0) {
        return normalizePhoneList(labeledMatches);
    }

    const telMatches = text.match(/tel:\+?[\d().\-\s]+/gi) || [];
    return normalizePhoneList(telMatches.map((value) => value.replace(/^tel:/i, "")));
}

function extractDateOfBirth(lines: string[], text: string): string {
    const labeledValue = extractValueByLabels(lines, [
        "date of birth",
        "birth date",
        "dob",
        "born"
    ]);

    return labeledValue || findFirstDateLikeValue(text);
}

function extractNationalities(lines: string[]): string[] {
    const value = extractValueByLabels(lines, [
        "nationality",
        "nationalities",
        "citizenship",
        "citizenships",
        "citizen"
    ]);

    return value ? splitListValue(value) : [];
}

function extractCountriesOfResidence(lines: string[]): string[] {
    const value = extractValueByLabels(lines, [
        "countries of residence",
        "country of residence",
        "residence country",
        "current country",
        "current location",
        "location",
        "based in"
    ]);

    if (!value) {
        return [];
    }

    const matchedCountries = matchCountries(value);
    return matchedCountries.length > 0 ? matchedCountries : splitListValue(value);
}

function extractName(lines: string[], title: string, url: string): string {
    const labeledValue = extractValueByLabels(lines, ["full name", "name", "candidate name"]);
    if (labeledValue && looksLikePersonName(labeledValue)) {
        return labeledValue;
    }

    const titleOrUrlCandidate = extractNameFromTitleOrUrl(title, url);
    if (titleOrUrlCandidate) {
        return titleOrUrlCandidate;
    }

    for (const line of lines.slice(0, 12)) {
        if (looksLikePersonName(line) && !looksLikeNavigationLabel(line)) {
            return line;
        }
    }

    return "";
}

function extractNameFromTitleOrUrl(title: string, url: string): string {
    const titleCandidate = normalizeTitleCandidate(title);
    if (titleCandidate && looksLikePersonName(titleCandidate)) {
        return titleCandidate;
    }

    const urlCandidate = normalizeUrlCandidate(url);
    if (urlCandidate && looksLikePersonName(urlCandidate)) {
        return urlCandidate;
    }

    return "";
}

function extractValueByLabels(lines: string[], labels: string[]): string {
    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        const lowerLine = line.toLowerCase();

        for (const label of labels) {
            if (!lowerLine.includes(label)) {
                continue;
            }

            const inlineValue = extractInlineValue(line, label);
            if (inlineValue) {
                return inlineValue;
            }

            const nextValue = findNextValueLine(lines, index);
            if (nextValue) {
                return nextValue;
            }
        }
    }

    return "";
}

function extractInlineValue(line: string, label: string): string {
    const pattern = new RegExp(`${escapeRegExp(label)}\\s*[:\\-]?\\s*(.+)$`, "i");
    const match = line.match(pattern);
    return cleanExtractedValue(match?.[1] || "");
}

function findNextValueLine(lines: string[], currentIndex: number): string {
    for (let index = currentIndex + 1; index < Math.min(lines.length, currentIndex + 3); index += 1) {
        const candidate = cleanExtractedValue(lines[index]);
        if (candidate && candidate.length <= 80) {
            return candidate;
        }
    }

    return "";
}

function splitListValue(value: string): string[] {
    return normalizeStringList(value.split(/[,;/|]/).map((item) => cleanExtractedValue(item)));
}

function normalizeTitleCandidate(title: string): string {
    return cleanExtractedValue((title.split(/[\-|–—|]/)[0] || "").replace(/\b(profile|resume|cv)\b/gi, ""));
}

function normalizeUrlCandidate(url: string): string {
    try {
        const pathname = new URL(url).pathname;
        const lastSegment = pathname.split("/").filter(Boolean).pop() || "";
        return cleanExtractedValue(lastSegment.replace(/[-_]+/g, " ").replace(/\b(me|profile)\b/gi, ""));
    } catch {
        return "";
    }
}

function cleanExtractedValue(value: string): string {
    return value
        .replace(/\s+/g, " ")
        .replace(/^[\s:,-]+/, "")
        .replace(/[\s:,-]+$/, "")
        .trim();
}

function looksLikePersonName(value: string): boolean {
    if (value.length < 3 || value.length > 60) {
        return false;
    }

    if (/\d|@|https?:\/\//i.test(value)) {
        return false;
    }

    const lowerValue = value.toLowerCase();
    if (looksLikeNavigationLabel(lowerValue)) {
        return false;
    }

    const words = value.split(/\s+/).filter(Boolean);
    if (words.length < 2 || words.length > 5) {
        return false;
    }

    return words.every((word) => /^[A-Z][A-Za-z'`.-]*$/.test(word) || /^[A-Za-z'`.-]+$/.test(word));
}

function looksLikeNavigationLabel(value: string): boolean {
    const lowerValue = value.toLowerCase();
    const ignoredTerms = [
        "talent summary",
        "load profile",
        "emails",
        "phone numbers",
        "date of birth",
        "nationalities",
        "countries of residence",
        "profile",
        "profil saya",
        "my profile",
        "dashboard",
        "settings",
        "jobstreet",
        "linkedin",
        "cari lowongan",
        "cari profil",
        "sumber daya karir",
        "perusahaan",
        "komunitas",
        "informasi pribadi",
        "ringkasan pribadi",
        "visibilitas profil",
        "resume default",
        "verifikasi riwayat karir"
    ];

    return ignoredTerms.some((term) => lowerValue.includes(term));
}

function findFirstDateLikeValue(text: string): string {
    const patterns = [
        /\b(?:\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})\b/,
        /\b(?:\d{4}[\/.-]\d{1,2}[\/.-]\d{1,2})\b/,
        /\b(?:\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{4})\b/i,
        /\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+\d{4})\b/i
    ];

    for (const pattern of patterns) {
        const match = text.match(pattern);
        if (match?.[0]) {
            return match[0];
        }
    }

    return "";
}

function matchCountries(value: string): string[] {
    const normalizedValue = value.toLowerCase();
    return COUNTRY_NAMES.filter((country) => {
        const escapedCountry = escapeRegExp(country.toLowerCase());
        return new RegExp(`(^|\\b)${escapedCountry}(\\b|$)`, "i").test(normalizedValue);
    });
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizePhoneList(values: string[]): string[] {
    return normalizeStringList(
        values.filter((value) => {
            const digitsOnly = value.replace(/\D/g, "");
            if (digitsOnly.length < 8 || digitsOnly.length > 15) {
                return false;
            }

            if (/^\d{2}\.\d{3}\.\d{3,}$/.test(value.trim())) {
                return false;
            }

            if (/^\d{2,3}(?:[.,]\d{3})+$/.test(value.trim())) {
                return false;
            }

            return true;
        })
    );
}

const COUNTRY_NAMES = [
    "Afghanistan", "Albania", "Algeria", "Andorra", "Angola", "Argentina", "Armenia",
    "Australia", "Austria", "Azerbaijan", "Bahrain", "Bangladesh", "Belarus", "Belgium",
    "Belize", "Benin", "Bhutan", "Bolivia", "Bosnia and Herzegovina", "Botswana", "Brazil",
    "Brunei", "Bulgaria", "Burkina Faso", "Burundi", "Cambodia", "Cameroon", "Canada",
    "Chad", "Chile", "China", "Colombia", "Congo", "Costa Rica", "Croatia", "Cuba",
    "Cyprus", "Czech Republic", "Denmark", "Dominican Republic", "Ecuador", "Egypt",
    "El Salvador", "Estonia", "Ethiopia", "Finland", "France", "Georgia", "Germany",
    "Ghana", "Greece", "Guatemala", "Haiti", "Honduras", "Hong Kong", "Hungary", "Iceland",
    "India", "Indonesia", "Iran", "Iraq", "Ireland", "Israel", "Italy", "Jamaica", "Japan",
    "Jordan", "Kazakhstan", "Kenya", "Kuwait", "Kyrgyzstan", "Laos", "Latvia", "Lebanon",
    "Libya", "Lithuania", "Luxembourg", "Macau", "Madagascar", "Malaysia", "Maldives",
    "Mali", "Malta", "Mexico", "Moldova", "Mongolia", "Morocco", "Myanmar", "Nepal",
    "Netherlands", "New Zealand", "Nicaragua", "Nigeria", "North Korea", "Norway", "Oman",
    "Pakistan", "Panama", "Paraguay", "Peru", "Philippines", "Poland", "Portugal", "Qatar",
    "Romania", "Russia", "Rwanda", "Saudi Arabia", "Senegal", "Serbia", "Singapore",
    "Slovakia", "Slovenia", "Somalia", "South Africa", "South Korea", "Spain", "Sri Lanka",
    "Sudan", "Sweden", "Switzerland", "Syria", "Taiwan", "Tajikistan", "Tanzania", "Thailand",
    "Tunisia", "Turkey", "Turkmenistan", "Uganda", "Ukraine", "United Arab Emirates",
    "United Kingdom", "United States", "Uruguay", "Uzbekistan", "Venezuela", "Vietnam",
    "Yemen", "Zambia", "Zimbabwe"
];
