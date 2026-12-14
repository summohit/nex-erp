import { Injectable } from '@angular/core';

/**
 * A live camera photo (14 Dec 2026): opens the laptop / phone camera in a
 * pop-up, the person takes a picture, and it comes back as a JPEG file.
 * Nothing can be picked from the gallery or disk: it is always taken now.
 *
 * Built with plain DOM so any page or service can ask for a photo without a
 * component in its template.
 */
export class CameraUnavailableError extends Error {
  constructor(public readonly reason: 'unsupported' | 'denied' | 'no-camera' | 'other') {
    super(reason);
  }
}

@Injectable({ providedIn: 'root' })
export class CameraCaptureService {
  /** Resolves to the photo, or null if the person cancels. Throws CameraUnavailableError. */
  async capture(title = 'Take a photo', hint = 'Look at the camera and press Capture.'): Promise<File | null> {
    if (!navigator.mediaDevices?.getUserMedia) throw new CameraUnavailableError('unsupported');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
    } catch (e: any) {
      const name = e?.name || '';
      throw new CameraUnavailableError(
        name === 'NotAllowedError' || name === 'SecurityError' ? 'denied'
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'no-camera' : 'other');
    }

    return new Promise<File | null>((resolve) => {
      const root = document.createElement('div');
      root.setAttribute('role', 'dialog');
      root.setAttribute('aria-modal', 'true');
      root.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.6);display:flex;align-items:center;justify-content:center;padding:16px;font-family:Inter,system-ui,sans-serif;';
      root.innerHTML = `
        <div style="width:100%;max-width:560px;background:#fff;border-radius:16px;box-shadow:0 24px 60px rgba(15,23,42,.3);overflow:hidden">
          <div style="padding:16px 20px;border-bottom:1px solid #f1f5f9">
            <div data-t style="font:700 17px Outfit,Inter,sans-serif;color:#0f172a"></div>
            <div data-h style="font-size:13px;color:#64748b;margin-top:3px"></div>
          </div>
          <div style="position:relative;background:#0f172a;aspect-ratio:4/3">
            <video data-v autoplay playsinline muted style="width:100%;height:100%;object-fit:cover;transform:scaleX(-1)"></video>
            <img data-i alt="" style="display:none;position:absolute;inset:0;width:100%;height:100%;object-fit:cover">
          </div>
          <div style="display:flex;gap:10px;justify-content:flex-end;padding:14px 20px;border-top:1px solid #f1f5f9">
            <button data-cancel type="button" style="height:38px;padding:0 16px;border-radius:10px;border:1px solid #e2e8f0;background:#fff;color:#334155;font:600 14px Inter,sans-serif;cursor:pointer">Cancel</button>
            <button data-retake type="button" style="display:none;height:38px;padding:0 16px;border-radius:10px;border:1px solid #e2e8f0;background:#fff;color:#334155;font:600 14px Inter,sans-serif;cursor:pointer">Retake</button>
            <button data-snap type="button" style="height:38px;padding:0 18px;border-radius:10px;border:0;background:#2563eb;color:#fff;font:600 14px Inter,sans-serif;cursor:pointer">Capture</button>
            <button data-use type="button" style="display:none;height:38px;padding:0 18px;border-radius:10px;border:0;background:#16a34a;color:#fff;font:600 14px Inter,sans-serif;cursor:pointer">Use this photo</button>
          </div>
        </div>`;
      (root.querySelector('[data-t]') as HTMLElement).textContent = title;
      (root.querySelector('[data-h]') as HTMLElement).textContent = hint;
      const video = root.querySelector('[data-v]') as HTMLVideoElement;
      const img = root.querySelector('[data-i]') as HTMLImageElement;
      const btn = (k: string) => root.querySelector(`[data-${k}]`) as HTMLButtonElement;
      video.srcObject = stream;
      document.body.appendChild(root);

      let blob: Blob | null = null;
      let previewUrl: string | null = null;
      const finish = (file: File | null) => {
        stream.getTracks().forEach((t) => t.stop());
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        document.removeEventListener('keydown', onKey);
        root.remove();
        resolve(file);
      };
      const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') finish(null); };
      document.addEventListener('keydown', onKey);

      btn('cancel').onclick = () => finish(null);
      btn('snap').onclick = () => {
        const w = video.videoWidth || 1280, h = video.videoHeight || 960;
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(video, 0, 0, w, h);
        // Date and time on the photo itself.
        const stamp = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
        const fs = Math.max(16, Math.round(w / 40));
        ctx.font = `600 ${fs}px Inter, sans-serif`;
        const tw = ctx.measureText(stamp).width;
        ctx.fillStyle = 'rgba(0,0,0,.55)';
        ctx.fillRect(w - tw - fs * 1.4, h - fs * 2, tw + fs, fs * 1.6);
        ctx.fillStyle = '#fff';
        ctx.fillText(stamp, w - tw - fs * 0.9, h - fs * 0.75);
        canvas.toBlob((b) => {
          if (!b) return;
          blob = b;
          previewUrl = URL.createObjectURL(b);
          img.src = previewUrl;
          img.style.display = 'block';
          btn('snap').style.display = 'none';
          btn('retake').style.display = '';
          btn('use').style.display = '';
        }, 'image/jpeg', 0.85);
      };
      btn('retake').onclick = () => {
        blob = null;
        if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
        img.style.display = 'none';
        btn('snap').style.display = '';
        btn('retake').style.display = 'none';
        btn('use').style.display = 'none';
      };
      btn('use').onclick = () => {
        if (!blob) return;
        finish(new File([blob], `clock-photo-${Date.now()}.jpg`, { type: 'image/jpeg' }));
      };
    });
  }
}
