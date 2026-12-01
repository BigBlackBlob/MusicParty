interface AudioTags {
  title?: string;
  artists?: string;
  album?: string;
}

const FRAME_TO_FIELD: Partial<Record<string, keyof AudioTags>> = {
  TIT2: 'title',
  TPE1: 'artists',
  TALB: 'album'
};

const textDecoder = (encoding: number | undefined) => {
  if (encoding === 1 || encoding === 2) return new TextDecoder('utf-16');
  return new TextDecoder('utf-8');
};

const trimNulls = (value: string) => value.replace(/\0+$/g, '').trim();

const readSynchsafe = (bytes: DataView, offset: number) =>
  (bytes.getUint8(offset) << 21) | (bytes.getUint8(offset + 1) << 14) | (bytes.getUint8(offset + 2) << 7) | bytes.getUint8(offset + 3);

export function parseId3v2Tags(buffer: ArrayBuffer | Uint8Array): AudioTags {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 10) return {};
  if (bytes[0] !== 73 || bytes[1] !== 68 || bytes[2] !== 51) return {};

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = bytes[3];
  const tagSize = readSynchsafe(view, 6);
  const tagEnd = Math.min(bytes.length, 10 + tagSize);
  const result: AudioTags = {};
  let offset = 10;

  while (offset + 10 <= tagEnd) {
    const frameId = String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
    if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
    const frameSize = version === 4 ? readSynchsafe(view, offset + 4) : view.getUint32(offset + 4);
    if (frameSize <= 0 || offset + 10 + frameSize > tagEnd) break;

    const field = FRAME_TO_FIELD[frameId];
    if (field && frameSize > 1) {
      const encoding = bytes[offset + 10];
      const frameBytes = bytes.slice(offset + 11, offset + 10 + frameSize);
      const value = trimNulls(textDecoder(encoding).decode(frameBytes));
      if (value) result[field] = value;
    }

    offset += 10 + frameSize;
  }

  return result;
}

export async function readAudioTagsFromFile(file: Blob) {
  const head = await file.slice(0, 256 * 1024).arrayBuffer();
  return parseId3v2Tags(head);
}
