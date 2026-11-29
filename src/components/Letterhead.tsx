import { useEffect, useState } from "react";

/** True once the logo has loaded and is a wide banner (letterhead) rather than a square mark. */
export function useWideLogo(src?: string | null) {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!src) return setWide(false);
    const i = new Image();
    i.onload = () => setWide(i.naturalWidth / Math.max(1, i.naturalHeight) > 2.2);
    i.src = src;
  }, [src]);
  return wide;
}

/** A wide letterhead logo, sized to fit printed headers. */
export function Banner({ src, height = 70, className = "" }: { src: string; height?: number; className?: string }) {
  return <img src={src} alt="" className={className} style={{ maxHeight: height, maxWidth: "100%", width: "auto", objectFit: "contain" }} />;
}
