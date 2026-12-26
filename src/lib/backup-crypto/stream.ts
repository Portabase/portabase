import crypto from "node:crypto";
import {Transform} from "node:stream";

const CIPHER = "AES-256-GCM";
const TAG_BYTES = 16;
const BASE_NONCE_BYTES = 8;
const LENGTH_BYTES = 4;
const DEFAULT_CHUNK_SIZE = 16 * 1024 * 1024;
const MAX_HEADER_BYTES = 64 * 1024;

type Header = {chunkSize: number; baseNonce: Buffer; kid?: string};

function invalidHeader(): Error {
    return new Error("Encrypted backup header is invalid");
}

function parseHeader(line: Buffer): Header {
    let parsed: unknown;
    try {
        parsed = JSON.parse(line.toString("utf8"));
    } catch {
        throw invalidHeader();
    }
    const header = parsed as {cipher?: unknown; chunk_size?: unknown; base_nonce?: unknown; kid?: unknown};
    if (
        header?.cipher !== CIPHER ||
        !Number.isInteger(header.chunk_size) ||
        (header.chunk_size as number) <= 0 ||
        !Array.isArray(header.base_nonce) ||
        header.base_nonce.length !== BASE_NONCE_BYTES
    ) {
        throw invalidHeader();
    }
    return {
        chunkSize: header.chunk_size as number,
        baseNonce: Buffer.from(header.base_nonce as number[]),
        kid: typeof header.kid === "string" ? header.kid : undefined,
    };
}

function headerLine(chunkSize: number, baseNonce: Buffer, kid: string | undefined): Buffer {
    const header = {version: 1, cipher: CIPHER, chunk_size: chunkSize, base_nonce: [...baseNonce], ...(kid ? {kid} : {})};
    return Buffer.from(`${JSON.stringify(header)}\n`, "utf8");
}

function nonceFor(baseNonce: Buffer, index: number): Buffer {
    const nonce = Buffer.alloc(BASE_NONCE_BYTES + 4);
    baseNonce.copy(nonce);
    nonce.writeUInt32BE(index, BASE_NONCE_BYTES);
    return nonce;
}

function sealChunk(key: Buffer, baseNonce: Buffer, index: number, plain: Buffer): Buffer[] {
    const cipher = crypto.createCipheriv("aes-256-gcm", key, nonceFor(baseNonce, index));
    const ciphertext = cipher.update(plain);
    cipher.final();
    const tag = cipher.getAuthTag();
    const length = Buffer.alloc(LENGTH_BYTES);
    length.writeUInt32BE(ciphertext.length + tag.length);
    return [length, ciphertext, tag];
}

function openChunk(key: Buffer, baseNonce: Buffer, index: number, body: Buffer): Buffer {
    try {
        const decipher = crypto.createDecipheriv("aes-256-gcm", key, nonceFor(baseNonce, index));
        decipher.setAuthTag(body.subarray(body.length - TAG_BYTES));
        const plain = decipher.update(body.subarray(0, body.length - TAG_BYTES));
        decipher.final();
        return plain;
    } catch {
        throw new Error(`Encrypted backup chunk ${index} failed authentication`);
    }
}

function checkedChunkLength(length: number, chunkSize: number, index: number): number {
    if (length < TAG_BYTES || length > chunkSize + TAG_BYTES) {
        throw new Error(`Encrypted backup chunk ${index} failed authentication`);
    }
    return length;
}

class ByteQueue {
    private parts: Buffer[] = [];
    length = 0;

    push(part: Buffer) {
        this.parts.push(part);
        this.length += part.length;
    }

    peek(count: number): Buffer {
        const gathered: Buffer[] = [];
        let remaining = count;
        for (const part of this.parts) {
            if (remaining <= 0) break;
            gathered.push(part.subarray(0, remaining));
            remaining -= part.length;
        }
        return Buffer.concat(gathered);
    }

    take(count: number): Buffer {
        const taken = this.peek(count);
        let remaining = count;
        while (remaining > 0) {
            const head = this.parts[0];
            if (head.length <= remaining) {
                this.parts.shift();
                remaining -= head.length;
            } else {
                this.parts[0] = head.subarray(remaining);
                remaining = 0;
            }
        }
        this.length -= count;
        return taken;
    }

    indexOf(byte: number): number {
        let offset = 0;
        for (const part of this.parts) {
            const found = part.indexOf(byte);
            if (found >= 0) return offset + found;
            offset += part.length;
        }
        return -1;
    }
}

export function reencryptStream(fromKey: Buffer, toKey: Buffer, kid: string | null, {sameSize = false} = {}): Transform {
    const queue = new ByteQueue();
    let targetNonce: Buffer = crypto.randomBytes(BASE_NONCE_BYTES);
    let source: Header | null = null;
    let index = 0;

    const drain = (push: (chunk: Buffer) => void) => {
        if (!source) {
            const end = queue.indexOf(0x0a);
            if (end < 0) {
                if (queue.length > MAX_HEADER_BYTES) throw invalidHeader();
                return;
            }
            source = parseHeader(queue.take(end + 1).subarray(0, end));
            if (sameSize) targetNonce = source.baseNonce;
            push(headerLine(source.chunkSize, targetNonce, kid ?? undefined));
        }
        while (queue.length >= LENGTH_BYTES) {
            const length = checkedChunkLength(queue.peek(LENGTH_BYTES).readUInt32BE(0), source.chunkSize, index);
            if (queue.length < LENGTH_BYTES + length) return;
            const body = queue.take(LENGTH_BYTES + length).subarray(LENGTH_BYTES);
            for (const part of sealChunk(toKey, targetNonce, index, openChunk(fromKey, source.baseNonce, index, body))) push(part);
            index += 1;
        }
    };

    return new Transform({
        transform(chunk: Buffer, _encoding, callback) {
            queue.push(chunk);
            try {
                drain((out) => this.push(out));
                callback();
            } catch (error) {
                callback(error as Error);
            }
        },
        flush(callback) {
            if (!source) return callback(invalidHeader());
            if (queue.length > 0) return callback(new Error("Encrypted backup is truncated"));
            callback();
        },
    });
}

function splitHeader(enc: Buffer): {header: Header; body: Buffer} {
    const end = enc.indexOf(0x0a);
    if (end < 0) throw invalidHeader();
    return {header: parseHeader(enc.subarray(0, end)), body: enc.subarray(end + 1)};
}

export function encryptBuffer(plain: Buffer, key: Buffer, kid: string | undefined, chunkSize = DEFAULT_CHUNK_SIZE): Buffer {
    const baseNonce = crypto.randomBytes(BASE_NONCE_BYTES);
    const parts = [headerLine(chunkSize, baseNonce, kid)];
    for (let start = 0, index = 0; start < plain.length; start += chunkSize, index += 1) {
        parts.push(...sealChunk(key, baseNonce, index, plain.subarray(start, start + chunkSize)));
    }
    return Buffer.concat(parts);
}

export function decryptBuffer(enc: Buffer, key: Buffer): Buffer {
    const {header, body} = splitHeader(enc);
    const parts: Buffer[] = [];
    let offset = 0;
    for (let index = 0; offset < body.length; index += 1) {
        if (body.length - offset < LENGTH_BYTES) throw new Error("Encrypted backup is truncated");
        const length = checkedChunkLength(body.readUInt32BE(offset), header.chunkSize, index);
        const end = offset + LENGTH_BYTES + length;
        if (end > body.length) throw new Error("Encrypted backup is truncated");
        parts.push(openChunk(key, header.baseNonce, index, body.subarray(offset + LENGTH_BYTES, end)));
        offset = end;
    }
    return Buffer.concat(parts);
}

export function reencryptBuffer(enc: Buffer, fromKey: Buffer, toKey: Buffer, kid: string | null): Buffer {
    const {header, body} = splitHeader(enc);
    const baseNonce = crypto.randomBytes(BASE_NONCE_BYTES);
    const head = headerLine(header.chunkSize, baseNonce, kid ?? undefined);
    const out = Buffer.allocUnsafe(head.length + body.length);
    let written = head.copy(out);
    let offset = 0;
    for (let index = 0; offset < body.length; index += 1) {
        if (body.length - offset < LENGTH_BYTES) throw new Error("Encrypted backup is truncated");
        const length = checkedChunkLength(body.readUInt32BE(offset), header.chunkSize, index);
        const end = offset + LENGTH_BYTES + length;
        if (end > body.length) throw new Error("Encrypted backup is truncated");
        const plain = openChunk(fromKey, header.baseNonce, index, body.subarray(offset + LENGTH_BYTES, end));
        for (const part of sealChunk(toKey, baseNonce, index, plain)) written += part.copy(out, written);
        offset = end;
    }
    return out;
}

export function headerKid(enc: Buffer): string | undefined {
    try {
        return splitHeader(enc).header.kid;
    } catch {
        return undefined;
    }
}
