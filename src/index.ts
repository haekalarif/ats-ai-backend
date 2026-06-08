import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { AIExtractorService } from "./services/aiExtractor";
import { AIExtractedProfile } from "./types";

dotenv.config();

const app = express();

app.use(cors());
app.use(express.json({ limit: "2mb" }));
const configuredApiKey = (
    process.env.OPENROUTER_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ""
).trim();

if (!configuredApiKey) {
    throw new Error(
        "Missing API key. Set OPENROUTER_API_KEY or OPENAI_API_KEY in ats-ai-backend/.env."
    );
}

const aiService = new AIExtractorService(configuredApiKey);

app.post("/api/client-log", (req, res) => {
    const { level = "info", message = "Client event", context = {} } = req.body ?? {};
    const timestamp = new Date().toISOString();
    console.log(`[client-log][${level}][${timestamp}] ${message}`, context);
    res.status(200).json({ ok: true });
});

app.post("/api/extract-profile", async (req, res) => {
    try {
        const { text } = req.body;

        if (!text) {
            console.warn("[extract-profile] Request rejected: missing page text");
            return res.status(400).json({ error: "text is required" });
        }
        const result: AIExtractedProfile = await aiService.extractProfile(text);

        res.status(200).json({ message: "Profile extracted successfully", data: result });

    } catch (error) {
        console.error("[extract-profile] Extraction failed:", error);
        res.status(500).json({ error: "Extraction failed" });
    }
});

app.listen(3000, () => {
    console.log("Backend running on http://localhost:3000");
});
