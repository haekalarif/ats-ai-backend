import OpenAI from 'openai';
import { AIExtractedProfile } from '../types';

export class AIExtractorService {
    private client: OpenAI;
    private model: string = "stepfun/step-3.5-flash:free";
    constructor(apiKey?: string) {
        this.client = new OpenAI({
            baseURL: "https://openrouter.ai/api/v1",
            apiKey: apiKey || process.env.OPENAI_API_KEY || ""
        });
    }

    async extractProfile(text: string): Promise<AIExtractedProfile> {
        const prompt = `
                You are an AI that extracts structured LinkedIn profile data.

                Return ONLY valid JSON.

                Extract:

                {
                "name": "",
                "headline": "",
                "location": "",
                "currentCompany": "",
                "lastEducation": "",
                "about": "",
                "lastExperience": {
                    "title": "",
                    "company": "",
                    "duration": "",
                    "description": ""
                },
                "skills": []
                }

                Profile Text:
                -----------------
                ${text}
                -----------------
        `;

        const completion = await this.client.chat.completions.create({
            model: this.model,
            messages: [
                {
                    role: "user",
                    content: prompt
                }
            ],
            stream: false
        });
        console.log("completion:", completion);
        const content = completion.choices?.[0]?.message.content;

        if (!content) {
            throw new Error("AI returned empty response");
        }

        try {
            return JSON.parse(content);
        } catch (err) {
            console.error("AI returned invalid JSON:", content);
            throw new Error("Invalid AI response format");
        }
    }
}
