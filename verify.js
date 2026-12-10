import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const { url, userText, imageBase64, mimeType } = req.body || {};
    let extractedContext = userText || "";
    let extractedMeta = null;

    if (url) {
      try {
        const microlinkRes = await fetch(
          `https://api.microlink.io/?url=${encodeURIComponent(url)}&meta=true`
        );
        const microlinkData = await microlinkRes.json();

        if (microlinkData.status === "success" && microlinkData.data) {
          const { title, description, publisher, author, date } = microlinkData.data;
          extractedMeta = { title, description, publisher, author, date };
          extractedContext += `\n[Data Ekstraksi URL Otomatis]:\nJudul: ${title || "-"}\nDeskripsi/Caption: ${description || "-"}\nPublisher/Platform: ${publisher || "-"}\nPenulis/Akun: ${author || "-"}`;
        }
      } catch (scrapeErr) {
        console.warn("Gagal ekstrak metadata Microlink:", scrapeErr);
      }
    }

    const parts = [];
    if (imageBase64 && mimeType) {
      parts.push({
        inlineData: { data: imageBase64, mimeType }
      });
    }

    const promptText = `Analisis informasi berikut untuk aplikasi cek fakta "Sumberin".
URL Target: ${url || "Tidak ada"}
Konteks Teks / Hasil Ekstraksi: ${extractedContext || "Gunakan pencarian web untuk melacak URL di atas."}

Tugas:
1. Identifikasi klaim utama berita/postingan tersebut.
2. Cari dan cocokkan dengan sumber berita utama yang kredibel menggunakan Google Search.
3. Kembalikan respons HANYA dalam format JSON valid:
{
  "status": "TERVERIFIKASI | PERLU_KONTEKS | INDIKASI_MISINFORMASI",
  "status_label": "Judul status singkat",
  "ringkasan_klaim": "Ringkasan klaim utama",
  "analisis_konteks": "Penjelasan fakta sebenarnya dibanding informasi yang beredar",
  "kata_kunci_pencarian": ["kata kunci 1", "kata kunci 2"],
  "rekomendasi_pencarian_kredibel": [
    { "media": "Nama Media", "topik_terkait": "Judul topik", "url_pencarian": "https://www.google.com/search?q=..." }
  ]
}`;

    parts.push({ text: promptText });

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [{ role: "user", parts }],
      config: {
        tools: [{ googleSearch: {} }],
        temperature: 0.2
      }
    });

    const rawText = (response.text || "{}")
      .replace(/```json/gi, "")
      .replace(/```/g, "")
      .trim();
    const parsedResult = JSON.parse(rawText);

    const groundingChunks =
      response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const verifiedSources = groundingChunks
      .filter((c) => c.web?.uri)
      .map((c) => ({
        title: c.web.title || "Sumber Terindeks",
        uri: c.web.uri
      }));

    return res.status(200).json({
      ...parsedResult,
      extractedMeta,
      verifiedSources
    });
  } catch (error) {
    console.error("Verify API Error:", error);
    return res.status(500).json({ error: "Gagal memproses verifikasi berita." });
  }
}
