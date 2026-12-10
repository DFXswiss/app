const Signatures: { type: string; bytes: number[] }[] = [
  { type: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { type: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { type: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
];

const SignatureLength = Math.max(...Signatures.map(({ bytes }) => bytes.length));

function readBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => resolve(new Uint8Array());
    reader.readAsArrayBuffer(blob);
  });
}

export async function toAttachment(file: File): Promise<File | undefined> {
  const head = await readBytes(file.slice(0, SignatureLength));
  const type = Signatures.find(({ bytes }) => bytes.every((byte, i) => head[i] === byte))?.type;

  return type ? new File([file], file.name, { type, lastModified: file.lastModified }) : undefined;
}
