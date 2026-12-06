import { useEffect, useRef, useState } from 'react';
import { isInlinePreviewType, normalizeContentType, PDF_TYPE } from 'src/util/safe-file-preview';
import type { JSX } from 'react';

interface FilePreviewPanelProps {
  // url is absent when the file is no inline type (see createFilePreview): only Download is offered
  preview?: { url?: string; contentType: string; name: string };
  label: string;
  onClose: () => void;
  // Must hit the API again — viewing and downloading are two audit events and must not share the
  // preview blob URL.
  onDownload?: () => void | Promise<void>;
}

// A file is shown inline only when it has a preview URL and its type is on the inline allowlist (PDF
// and raster images, never SVG or markup): a blob: URL in the page can be opened in a new tab, where
// a scriptable type runs as the app. Non-PDF files get a Download button that the parent must
// implement as a second API fetch (logged as download). PDFs have no Download button — save stays on
// the browser PDF toolbar. An image the browser cannot decode (e.g. HEIC outside Safari) falls back
// to the hint instead of a broken image.
function isPdf(contentType: string): boolean {
  return normalizeContentType(contentType) === PDF_TYPE;
}

export function FilePreviewPanel({ preview, label, onClose, onDownload }: FilePreviewPanelProps): JSX.Element {
  const [undecodableUrl, setUndecodableUrl] = useState<string>();
  const [isDownloading, setIsDownloading] = useState(false);
  const downloadBusyRef = useRef(false);
  const downloadGenRef = useRef(0);
  const inlineUrl = preview?.url && isInlinePreviewType(preview.contentType) ? preview.url : undefined;

  // Keyed on the preview itself, not its URL: download-only files have no URL, so switching between
  // two of them must still release the Download button of the previous one.
  useEffect(() => {
    downloadGenRef.current += 1;
    downloadBusyRef.current = false;
    setIsDownloading(false);
  }, [preview]);

  return (
    <div className="flex-1 min-w-[400px]">
      <div className="flex justify-between items-center mb-2 gap-2">
        <h2 className="text-dfxGray-700 truncate min-w-0">{preview ? preview.name : label}</h2>
        {preview && (
          <div className="flex items-center gap-2 shrink-0">
            {onDownload && !(inlineUrl && isPdf(preview.contentType)) && (
              <button
                type="button"
                disabled={isDownloading}
                className="px-3 py-1 text-xs font-medium bg-dfxBlue-800 text-white rounded hover:bg-dfxBlue-800/80 transition-colors disabled:opacity-50"
                onClick={() => {
                  if (downloadBusyRef.current) return;
                  downloadBusyRef.current = true;
                  setIsDownloading(true);
                  const gen = downloadGenRef.current;
                  Promise.resolve(onDownload()).finally(() => {
                    if (downloadGenRef.current !== gen) return;
                    downloadBusyRef.current = false;
                    setIsDownloading(false);
                  });
                }}
              >
                {isDownloading ? 'Downloading...' : 'Download'}
              </button>
            )}
            <button onClick={onClose} className="text-dfxGray-700 hover:text-dfxBlue-800 text-2xl font-bold px-2">
              ×
            </button>
          </div>
        )}
      </div>
      <div className="bg-white rounded-lg shadow-sm h-[70vh] flex items-center justify-center">{renderBody()}</div>
    </div>
  );

  function renderBody(): JSX.Element {
    if (!preview) return <div className="text-dfxGray-700 text-sm">Click a file to preview</div>;
    if (!inlineUrl || undecodableUrl === inlineUrl) {
      return <div className="text-dfxGray-700 text-sm">No preview for this format, download it instead.</div>;
    }
    if (isPdf(preview.contentType)) {
      return <embed src={`${inlineUrl}#navpanes=0`} type={PDF_TYPE} className="w-full h-full" />;
    }
    const url = inlineUrl;
    return (
      <img
        key={url}
        src={url}
        alt={preview.name}
        className="max-w-full max-h-full object-contain"
        onError={(event) => {
          if (event.currentTarget.src === url) {
            setUndecodableUrl(url);
          }
        }}
      />
    );
  }
}
