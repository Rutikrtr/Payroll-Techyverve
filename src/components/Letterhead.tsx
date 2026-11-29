import { useEffect, useState } from "react";

/** Crop away white / transparent margins so the logo lines up with the text beside it. */
export function trimImage(img: HTMLImageElement): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    if (data[i + 3] < 16 || (data[i] > 238 && data[i + 1] > 238 && data[i + 2] > 238)) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0 || (x0 === 0 && y0 === 0 && x1 === width - 1 && y1 === height - 1)) return c;
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext("2d")!.drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/** For a wide banner (letterhead) logo: its margin-trimmed version. Null for a square mark or no logo. */
export function useWideLogo(src?: string | null) {
  const [wide, setWide] = useState<string | null>(null);
  useEffect(() => {
    setWide(null);
    if (!src) return;
    const i = new Image();
    i.onload = () => {
      try {
        const t = trimImage(i);
        setWide(t.width / Math.max(1, t.height) > 2.2 ? t.toDataURL("image/png") : null);
      } catch { setWide(i.naturalWidth / Math.max(1, i.naturalHeight) > 2.2 ? src : null); }
    };
    i.src = src;
  }, [src]);
  return wide;
}

/** A wide letterhead logo, sized to fit printed headers. */
export function Banner({ src, height = 70, className = "" }: { src: string; height?: number; className?: string }) {
  return <img src={src} alt="" className={`block ${className}`} style={{ maxHeight: height, maxWidth: "100%", width: "auto", objectFit: "contain" }} />;
}
