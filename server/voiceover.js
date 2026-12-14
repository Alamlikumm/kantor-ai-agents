// Voiceover generator: ElevenLabs TTS (utama) dengan auto-fallback ke Microsoft Edge-TTS (gratis).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { generateEdgeTTS, VOICES } from './edge_tts.js';

const DEFAULT_ELEVENLABS_VOICE_ID = 'pNInz6obpgDQGcFmaJgB'; // Adam (Multilingual v2, jelas & natural untuk bahasa Indonesia)
const DEFAULT_ELEVENLABS_MODEL = 'eleven_multilingual_v2';

export function isElevenLabsConfigured() {
  return Boolean((process.env.ELEVENLABS_API_KEY || '').trim());
}

/**
 * Generate audio MP3 via ElevenLabs; otomatis fallback ke Edge-TTS jika API key kosong,
 * kuota habis (401/402/429), atau terjadi error jaringan.
 */
export async function generateVoiceover({
  text,
  outputPath,
  voiceId = process.env.ELEVENLABS_VOICE_ID || DEFAULT_ELEVENLABS_VOICE_ID,
  modelId = process.env.ELEVENLABS_MODEL_ID || DEFAULT_ELEVENLABS_MODEL,
  edgeVoice = VOICES.GADIS,
}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    return { success: false, error: 'Teks narasi voiceover kosong.' };
  }

  const outDir = dirname(outputPath);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

  const apiKey = (process.env.ELEVENLABS_API_KEY || '').trim();
  let fallbackReason = null;

  if (apiKey) {
    try {
      const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'xi-api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text: cleanText,
          model_id: modelId,
          voice_settings: {
            stability: 0.5,
            similarity_boost: 0.75,
            style: 0.25,
            use_speaker_boost: true,
          },
        }),
        signal: AbortSignal.timeout(45000),
      });

      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 1000) {
          writeFileSync(outputPath, buf);
          return {
            success: true,
            audioPath: outputPath,
            engine: 'elevenlabs',
            voiceId,
            modelId,
          };
        }
        fallbackReason = 'Respon audio ElevenLabs kosong';
      } else {
        const errBody = await res.text().catch(() => '');
        fallbackReason = `ElevenLabs HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 140)}` : ''}`;
      }
    } catch (err) {
      fallbackReason = `ElevenLabs error: ${err.message}`;
    }
    console.warn(`[voiceover] ${fallbackReason} — beralih otomatis ke Edge-TTS (gratis).`);
  } else {
    fallbackReason = 'ELEVENLABS_API_KEY belum diisi';
  }

  const edgeRes = await generateEdgeTTS({ text: cleanText, outputPath, voice: edgeVoice });
  if (edgeRes?.success && existsSync(outputPath)) {
    return {
      success: true,
      audioPath: outputPath,
      engine: apiKey ? 'edge_tts_fallback' : 'edge_tts',
      voice: edgeVoice,
      fallbackReason,
    };
  }

  return {
    success: false,
    error: edgeRes?.error || fallbackReason || 'Gagal membuat voiceover.',
  };
}
