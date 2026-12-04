import { useEffect, useState } from "react";
import QRCode from "qrcode";

export function Qr({ url, size = 320 }: { url: string; size?: number }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    QRCode.toDataURL(url, { width: size * 2, margin: 1, errorCorrectionLevel: "M" }).then(setSrc).catch(() => setSrc(""));
  }, [url, size]);
  return src ? <img className="qr" src={src} width={size} height={size} alt={`QR code for ${url}`} /> : null;
}
