import { Injectable, InternalServerErrorException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';

/** Groq said "too many requests" (429). Not the candidate's fault — wait and try again. */
export class AiRateLimitedError extends Error {}

@Injectable()
export class AiService {
  private get apiKey(): string {
    if (process.env.GROQ_API_KEY) return process.env.GROQ_API_KEY;
    try {
      const envPath = path.join(process.cwd(), '.env');
      if (fs.existsSync(envPath)) {
        const content = fs.readFileSync(envPath, 'utf8');
        const match = content.match(/GROQ_API_KEY\s*=\s*["']?([^"'\r\n]+)["']?/);
        if (match && match[1]) return match[1].trim();
      }
    } catch (e) {
      console.error('Error reading .env manually:', e);
    }
    return '';
  }

  /** Speech to text with Groq Whisper Large v3 Turbo (MIRA notes, 22 Dec 2026). Returns null on failure. */
  async transcribe(audio: Buffer, filename: string, mime: string, prompt?: string, retry = true): Promise<string | null> {
    const key = this.apiKey;
    if (!key) return null;
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(audio)], { type: mime || 'audio/webm' }), filename || 'audio.webm');
      form.append('model', 'whisper-large-v3-turbo');
      form.append('response_format', 'json');
      form.append('temperature', '0');
      if (prompt) form.append('prompt', prompt.slice(0, 800));
      const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form });
      if (!response.ok) {
        console.error('[MIRA notes] Groq transcribe error:', response.status, (await response.text()).slice(0, 300));
        if (retry && (response.status === 429 || response.status >= 500)) { await new Promise((r) => setTimeout(r, 800)); return this.transcribe(audio, filename, mime, prompt, false); }
        return null;
      }
      const data: any = await response.json();
      return typeof data?.text === 'string' ? data.text.trim() : null;
    } catch (err: any) {
      console.error('[MIRA notes] Groq transcribe error:', err.message || err, retry ? '(trying once more)' : '');
      // A network blip ("fetch failed"): try once more before giving up on this piece.
      if (retry) { await new Promise((r) => setTimeout(r, 800)); return this.transcribe(audio, filename, mime, prompt, false); }
      return null;
    }
  }

  /**
   * Plain chat completion for the website chat bot. Returns null instead of
   * throwing when there is no key or Groq fails, so the caller can fall back to
   * a keyword answer — a visitor must never see a 500 from the chat bubble.
   */
  async chatCompletion(
    messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
    opts: { temperature?: number; maxTokens?: number; json?: boolean } = {},
  ): Promise<string | null> {
    const key = this.apiKey;
    if (!key) return null;
    try {
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages,
          temperature: opts.temperature ?? 0.3,
          max_tokens: opts.maxTokens ?? 700,
          ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
        }),
      });
      if (!response.ok) {
        console.error('Groq chat error:', response.status, await response.text());
        return null;
      }
      const data = await response.json();
      return data.choices?.[0]?.message?.content ?? null;
    } catch (err: any) {
      console.error('Groq chat error:', err.message || err);
      return null;
    }
  }

  /**
   * Looks at images (Vault AI summary, 16 Dec 2026) with Groq's vision model.
   * images = data URLs (Groq: at most 5, about 4 MB each as base64). Returns the
   * reply text with any <think> block removed, or null on failure.
   */
  async visionCompletion(system: string, prompt: string, images: string[], opts: { maxTokens?: number } = {}): Promise<string | null> {
    const key = this.apiKey;
    if (!key || !images.length) return null;
    try {
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b',
          temperature: 0.2,
          max_tokens: opts.maxTokens ?? 3000,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: [{ type: 'text', text: prompt }, ...images.slice(0, 5).map((url) => ({ type: 'image_url', image_url: { url } }))] },
          ],
        }),
      });
      if (!response.ok) {
        console.error('Groq vision error:', response.status, (await response.text()).slice(0, 400));
        return null;
      }
      const data = await response.json();
      const out = String(data.choices?.[0]?.message?.content ?? '');
      return out.replace(/<think>[\s\S]*?<\/think>/g, '').trim() || null;
    } catch (err: any) {
      console.error('Groq vision error:', err.message || err);
      return null;
    }
  }

  async generateJobDescription(prompt: { title: string; department?: string; location?: string; instructions?: string }): Promise<string> {
    const key = this.apiKey;
    if (!key) {
      console.error('GROQ_API_KEY not found in process.env or .env file');
      throw new InternalServerErrorException('Groq API key is not set in environment.');
    }

    const systemPrompt = `You are an expert HR Specialist and Technical Recruiter. Generate a professional, comprehensive, and well-structured job description for an ERP recruitment portal. 
Include sections:
- **About the Role**
- **Key Responsibilities** (bullet points)
- **Requirements & Qualifications** (bullet points)
- **Suggested Screening Questions** (3-4 technical/culture-fit questions)

Format cleanly with GitHub Flavored Markdown styling. Keep the tone professional, encouraging, and clear.`;

    const userMessage = `Job Title: ${prompt.title || 'Role'}
Department: ${prompt.department || 'General'}
Location: ${prompt.location || 'Remote'}
${prompt.instructions ? `Special Instructions / Key Skills: ${prompt.instructions}` : ''}`;

    try {
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${key}`,
        },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage },
          ],
          temperature: 0.7,
          max_tokens: 1024,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error('Groq API Error Output:', response.status, errorText);
        throw new Error(`Groq API returned status ${response.status}: ${errorText}`);
      }

      const data = await response.json();
      return data.choices?.[0]?.message?.content || 'Failed to generate job description.';
    } catch (err: any) {
      console.error('AI Service Error:', err.message || err);
      throw new InternalServerErrorException(err.message || 'Error communicating with Groq AI Service');
    }
  }

  async scoreResume(resumeText: string, jobDescription: string): Promise<{ score: number, summary: string }> {
    const key = this.apiKey;
    if (!key) {
      throw new InternalServerErrorException('Groq API key is not set in environment.');
    }

    const systemPrompt = `You are an expert ATS (Applicant Tracking System) AI screener. 
Your job is to read the candidate's resume and the job description, and output a JSON object evaluating their fit.
You MUST reply ONLY with a valid JSON object in the following format:
{
  "score": <number between 0 and 100>,
  "matchingSkills": ["skill1", "skill2"],
  "missingSkills": ["skill1", "skill2"],
  "strengths": "<a 1 to 2 sentence summary of strengths>",
  "recommendation": "STRONG_HIRE" | "CONSIDER" | "NOT_RECOMMENDED"
}
Do not include any markdown blocks, backticks, or other text outside the JSON.`;

    const userMessage = `=== JOB DESCRIPTION ===\n${jobDescription}\n\n=== CANDIDATE RESUME ===\n${resumeText}`;

    try {
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${key}`,
        },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage },
          ],
          temperature: 0.2, // Low temperature for more analytical/consistent scoring
          max_tokens: 1024,
        }),
      });

      if (response.status === 429) {
        throw new AiRateLimitedError('Groq API rate limit (429)');
      }
      if (!response.ok) {
        throw new Error(`Groq API returned status ${response.status}`);
      }

      const data = await response.json();
      const content = data.choices?.[0]?.message?.content?.trim() || '';
      
      // Try to parse the JSON
      // Sometimes the model might still wrap it in ```json ... ```
      let jsonStr = content;
      if (jsonStr.startsWith('\`\`\`json')) {
        jsonStr = jsonStr.replace(/^\`\`\`json/, '').replace(/\`\`\`$/, '').trim();
      } else if (jsonStr.startsWith('\`\`\`')) {
        jsonStr = jsonStr.replace(/^\`\`\`/, '').replace(/\`\`\`$/, '').trim();
      }

      const parsed = JSON.parse(jsonStr);
      return {
        score: typeof parsed.score === 'number' ? parsed.score : parseInt(parsed.score, 10) || 0,
        summary: JSON.stringify(parsed)
      };
    } catch (err: any) {
      // Throw rather than return a score of 0: the caller saved that 0 as the
      // candidate's real "0% Match", so a rate limit or a malformed reply became
      // a permanent verdict. Thrown, the application stays unscored and is retried.
      if (err instanceof AiRateLimitedError) throw err;
      console.error('AI ATS Scoring Error:', err.message || err);
      throw new Error(`AI scoring failed: ${err.message || err}`);
    }
  }
}
