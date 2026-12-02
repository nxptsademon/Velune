/**
 * Background renderers. Layers are rebuilt only when the background type or
 * source changes; everything else is CSS variables.
 *
 * Blur is *baked*: the image is downscaled and box-blurred once on a tiny
 * canvas, and the result is shown as a plain image. A live CSS `filter: blur()`
 * would be re-evaluated for every repaint above it (progress bar, lyrics),
 * which measured as the single largest CPU cost on machines without GPU
 * compositing. Only video keeps a live blur (Balanced+ only).
 */
import type { Tier } from '../engine/catalog';
import type { Bridge } from '../shared/ipc';
import type { Appearance, Background } from '../shared/settings';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
}

export class BackgroundView {
  private key = '';
  private albumImgs: HTMLImageElement[] = [];
  private albumFront = 0;
  private video: HTMLVideoElement | null = null;
  private artUrl: string | null = null;
  private playing = false;
  private visible = true;
  private tier: Tier = 1;
  private blurPx = 0;
  private imageSrc = '';
  private bakeToken = 0;
  private objectUrls: string[] = [];

  constructor(
    private host: HTMLElement,
    private card: HTMLElement,
    private bridge: Bridge,
  ) {}

  apply(bg: Background, ap: Appearance, tier: Tier, nativeBlur: boolean) {
    this.tier = tier;
    const type = bg.type === 'acrylic' && !nativeBlur ? 'glass' : bg.type;
    const c = this.card.style;
    c.setProperty('--tint', String(bg.tint));
    c.setProperty('--blur', `${ap.blur}px`);
    c.setProperty('--glass', String(ap.glass));
    c.setProperty('--bg-fit', bg.fit);
    for (const cls of [...this.card.classList]) if (cls.startsWith('bgt-')) this.card.classList.remove(cls);
    this.card.classList.add(`bgt-${type}`);

    if (type === 'solid') c.setProperty('--bg-fill', bg.color);
    if (type === 'gradient') c.setProperty('--bg-fill', `linear-gradient(${bg.gradient.angle}deg, ${bg.gradient.from}, ${bg.gradient.to})`);
    if (type === 'animated-gradient') {
      const [a, b, d = a] = bg.animated.colors;
      c.setProperty('--ag-1', a);
      c.setProperty('--ag-2', b);
      c.setProperty('--ag-3', d);
      c.setProperty('--ag-base', `color-mix(in srgb, ${a} 35%, #08080c)`);
      c.setProperty('--ag-dur', `${(40 / bg.animated.speed).toFixed(1)}s`);
    }

    // Blurring video frames costs GPU every frame; skip it in Eco.
    const blurVideo = type === 'video' && ap.blur > 0 && tier > 0;
    this.blurPx = ap.blur;
    // Album/image blur is baked into a bitmap, so a blur change re-bakes.
    const bakedBlur = type === 'album' || type === 'image' ? ap.blur : '';
    const key = [type, type === 'image' ? bg.image : '', type === 'video' ? bg.video : '', blurVideo, bakedBlur].join('|');
    if (key !== this.key) {
      this.key = key;
      this.build(type, bg, ap, blurVideo);
    }
    this.syncVideo();
  }

  private build(type: string, bg: Background, ap: Appearance, blurVideo: boolean) {
    this.teardown();
    const layers: HTMLElement[] = [];
    switch (type) {
      case 'transparent':
        break;
      case 'glass':
        layers.push(el('div', 'bg-glass'));
        break;
      case 'acrylic':
        layers.push(el('div', 'bg-acrylic'));
        break;
      case 'solid':
      case 'gradient':
        layers.push(el('div', 'bg-fill'));
        break;
      case 'animated-gradient':
        layers.push(el('div', 'bg-anim'));
        break;
      case 'album': {
        this.albumImgs = [0, 1].map(() => {
          const img = el('img', 'bg-media bg-baked');
          img.alt = '';
          img.decoding = 'async';
          img.crossOrigin = 'anonymous';
          img.style.opacity = '0';
          return img;
        });
        layers.push(...this.albumImgs, el('div', 'bg-tint'));
        if (this.artUrl) this.setArt(this.artUrl);
        break;
      }
      case 'image': {
        const img = el('img', 'bg-media');
        img.alt = '';
        img.decoding = 'async';
        this.imageSrc = bg.image ? this.bridge.fileUrl(bg.image) : '';
        if (this.imageSrc) void this.showBlurred(img, this.imageSrc, ap.blur);
        layers.push(img, el('div', 'bg-tint'));
        break;
      }
      case 'video': {
        const v = el('video', `bg-media${blurVideo ? ' bg-blurred' : ''}`);
        v.muted = true;
        v.loop = true;
        v.playsInline = true;
        v.preload = 'auto';
        v.disablePictureInPicture = true;
        if (bg.video) v.src = this.bridge.fileUrl(bg.video);
        this.video = v;
        layers.push(v, el('div', 'bg-tint'));
        break;
      }
    }
    if (type !== 'transparent') layers.push(el('div', 'bg-frost'));
    this.host.replaceChildren(...layers);
  }

  /** Show `src` in `img`, blurred by baking when blur > 0. */
  private async showBlurred(img: HTMLImageElement, src: string, blur: number, onShown?: () => void) {
    const token = ++this.bakeToken;
    let url = src;
    if (blur > 0) {
      const baked = await bakeBlur(src, blur);
      if (token !== this.bakeToken) {
        if (baked) URL.revokeObjectURL(baked);
        return;
      }
      if (baked) {
        url = baked;
        this.trackObjectUrl(baked);
      } else {
        img.classList.add('bg-blurred'); // fallback: live CSS blur (e.g. cross-origin image)
      }
    }
    img.onload = () => onShown?.();
    img.src = url;
  }

  private trackObjectUrl(url: string) {
    this.objectUrls.push(url);
    // Two may be on screen during a crossfade; anything older is released.
    while (this.objectUrls.length > 2) URL.revokeObjectURL(this.objectUrls.shift()!);
  }

  private teardown() {
    if (this.video) {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load(); // releases the decoder
      this.video = null;
    }
    this.albumImgs = [];
    this.bakeToken++;
    for (const u of this.objectUrls.splice(0)) URL.revokeObjectURL(u);
    this.host.replaceChildren();
  }

  /** Crossfade the blurred album-art background. */
  setArt(url: string | null) {
    this.artUrl = url;
    if (this.albumImgs.length !== 2) return;
    const back = this.albumImgs[1 - this.albumFront];
    const front = this.albumImgs[this.albumFront];
    if (!url) {
      front.style.opacity = '0';
      back.style.opacity = '0';
      return;
    }
    void this.showBlurred(back, url, this.blurPx, () => {
      back.style.opacity = '1';
      front.style.opacity = '0';
      this.albumFront = 1 - this.albumFront;
    });
  }

  playState(playing: boolean) {
    this.playing = playing;
    this.syncVideo();
  }

  visibility(visible: boolean) {
    this.visible = visible;
    this.syncVideo();
  }

  private syncVideo() {
    const v = this.video;
    if (!v) return;
    if (this.playing && this.visible && this.tier > 0) void v.play().catch(() => {});
    else v.pause();
  }
}

/**
 * Blur an image once: draw it into a tiny canvas (the stronger the blur, the
 * smaller), smooth it with a few box-blur passes and boost saturation. When
 * the browser upscales the result with bilinear filtering it looks like a
 * large-radius gaussian blur, at the cost of a single static image.
 */
export async function bakeBlur(src: string, blurPx: number): Promise<string | null> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.src = src;
    await img.decode();
    const long = Math.max(12, Math.min(96, Math.round(320 / (1 + blurPx / 5))));
    const ratio = img.naturalHeight / Math.max(1, img.naturalWidth);
    const w = ratio <= 1 ? long : Math.max(8, Math.round(long / ratio));
    const h = ratio <= 1 ? Math.max(8, Math.round(long * ratio)) : long;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    if (!g) return null;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, w, h);
    const data = g.getImageData(0, 0, w, h);
    boxBlur(data.data, w, h, 2, 3);
    saturate(data.data, 1.35);
    g.putImageData(data, 0, 0);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    canvas.width = canvas.height = 0;
    return blob ? URL.createObjectURL(blob) : null;
  } catch {
    return null; // tainted canvas or decode failure
  }
}

function boxBlur(px: Uint8ClampedArray, w: number, h: number, radius: number, passes: number) {
  const tmp = new Uint8ClampedArray(px.length);
  const span = radius * 2 + 1;
  for (let pass = 0; pass < passes; pass++) {
    for (const [src, dst, horizontal] of [
      [px, tmp, true],
      [tmp, px, false],
    ] as const) {
      const outer = horizontal ? h : w;
      const inner = horizontal ? w : h;
      for (let o = 0; o < outer; o++) {
        for (let c = 0; c < 4; c++) {
          let acc = 0;
          for (let k = -radius; k <= radius; k++) {
            const i = Math.min(inner - 1, Math.max(0, k));
            acc += src[(horizontal ? o * w + i : i * w + o) * 4 + c];
          }
          for (let i = 0; i < inner; i++) {
            dst[(horizontal ? o * w + i : i * w + o) * 4 + c] = acc / span;
            const add = Math.min(inner - 1, i + radius + 1);
            const sub = Math.max(0, i - radius);
            acc += src[(horizontal ? o * w + add : add * w + o) * 4 + c] - src[(horizontal ? o * w + sub : sub * w + o) * 4 + c];
          }
        }
      }
    }
  }
}

function saturate(px: Uint8ClampedArray, amount: number) {
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i];
    const g = px[i + 1];
    const b = px[i + 2];
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    px[i] = l + (r - l) * amount;
    px[i + 1] = l + (g - l) * amount;
    px[i + 2] = l + (b - l) * amount;
  }
}
