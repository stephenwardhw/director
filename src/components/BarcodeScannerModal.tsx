import React, { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { Camera, Keyboard, X } from 'lucide-react';

interface BarcodeScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (code: string) => void;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  open,
  onClose,
  onDetected,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [status, setStatus] = useState<'starting' | 'scanning' | 'error'>('starting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let zxingReader: BrowserMultiFormatReader | null = null;

    const handleCode = (code: string) => {
      if (cancelled || !code.trim()) return;
      cancelled = true;
      onDetected(code.trim());
    };

    const startScanner = async () => {
      setStatus('starting');
      setErrorMsg(null);

      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('error');
        setErrorMsg('Camera access is not available in this browser. Enter the barcode digits below instead.');
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      } catch {
        if (!cancelled) {
          setStatus('error');
          setErrorMsg('Camera permission was denied or no camera was found. Enter the barcode number below.');
        }
        return;
      }

      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play().catch(() => {});
      setStatus('scanning');

      // Prefer native BarcodeDetector when available
      const win = window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => {
          detect: (el: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
        };
      };

      if (win.BarcodeDetector) {
        try {
          const detector = new win.BarcodeDetector({
            formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'],
          });
          const tick = async () => {
            if (cancelled || !videoRef.current) return;
            try {
              const found = await detector.detect(videoRef.current);
              if (found.length > 0 && found[0].rawValue) {
                handleCode(found[0].rawValue);
                return;
              }
            } catch {
              // Keep polling
            }
            rafId = requestAnimationFrame(() => void tick());
          };
          rafId = requestAnimationFrame(() => void tick());
          return;
        } catch {
          // Fall back to ZXing
        }
      }

      // ZXing fallback for Firefox / Safari / desktop browsers
      try {
        zxingReader = new BrowserMultiFormatReader();
        await zxingReader.decodeFromVideoElement(video, (result) => {
          if (result) {
            handleCode(result.getText());
          }
        });
      } catch {
        if (!cancelled) {
          setStatus('error');
          setErrorMsg('Could not initialize barcode decoder. You can type the UPC/EAN number manually below.');
        }
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (zxingReader) {
        try {
          const controls = zxingReader as unknown as { reset?: () => void };
          controls.reset?.();
        } catch {
          // Ignore cleanup errors
        }
      }
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [open, onDetected]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Scan Movie Barcode"
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#1a1613] border border-[#f4efe6]/12 overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#f4efe6]/10">
          <div className="flex items-center gap-2.5">
            <Camera className="w-5 h-5 text-[#d4943a]" />
            <h3 className="font-display text-xl tracking-wide text-[#f4efe6]">Scan Movie Box Barcode</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scanner"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#2a231d]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="relative aspect-[16/10] w-full rounded-xl overflow-hidden bg-black border border-[#f4efe6]/12">
            <video
              ref={videoRef}
              playsInline
              muted
              className="w-full h-full object-cover"
            />
            {status === 'scanning' && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-3/4 h-28 border-2 border-[#d4943a]/85 rounded-lg shadow-[0_0_0_9999px_rgba(0,0,0,0.4)] flex items-center">
                  <div className="w-full h-0.5 bg-[#e3a84f]/80" />
                </div>
              </div>
            )}
            {status === 'starting' && (
              <div className="absolute inset-0 flex items-center justify-center text-sm text-[#d8cfc0] bg-black/70">
                Starting camera…
              </div>
            )}
            {status === 'error' && (
              <div className="absolute inset-0 flex items-center justify-center p-5 text-center text-sm text-[#f4c6c6] bg-[#1a1613]/95">
                {errorMsg}
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (manualCode.trim()) onDetected(manualCode.trim());
            }}
            className="pt-2 border-t border-[#f4efe6]/10"
          >
            <label htmlFor="manual-barcode" className="flex items-center gap-2 text-xs font-medium text-[#d8cfc0] mb-2">
              <Keyboard className="w-3.5 h-3.5 text-[#d4943a]" />
              Or enter UPC / EAN barcode manually
            </label>
            <div className="flex gap-2">
              <input
                id="manual-barcode"
                type="text"
                inputMode="numeric"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="e.g. 043396045217"
                className="flex-1 min-h-[44px] rounded-lg bg-[#14110f] border border-[#f4efe6]/15 px-3.5 font-mono text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
              />
              <button
                type="submit"
                className="min-h-[44px] px-4 rounded-lg bg-[#d4943a] text-[#14110f] font-semibold text-sm hover:bg-[#e3a84f] transition-colors whitespace-nowrap"
              >
                Look Up
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
