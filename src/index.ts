import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { AIExtractorService } from "./services/aiExtractor";
import { AIExtractedProfile } from "./types";

dotenv.config();

const app = express();

app.use(cors());
app.use(express.json({ limit: "2mb" }));
const aiService = new AIExtractorService();

app.post("/api/extract-profile", async (req, res) => {
    try {
        const { text } = req.body;

        if (!text) {
            return res.status(400).json({ error: "text is required" });
        }
        const result: AIExtractedProfile = await aiService.extractProfile(text);

        res.status(200).json({ message: "Profile extracted successfully", data: result });

    } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Extraction failed" });
    }
});

app.listen(3000, () => {
    console.log("Backend running on http://localhost:3000");
});
