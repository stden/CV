const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const {
    isCleanPng,
    nextJpegSegment,
    isCleanJpeg,
    isCleanWebp,
    isCleanDib,
    isCleanIcon,
    imageChecks,
    isCleanFont,
    pdfOutput,
    inspectPdf,
} = require('../scripts/lib/confidential-media');

function pngChunk(type, payload) {
    const out = Buffer.alloc(12 + payload.length);
    out.writeUInt32BE(payload.length, 0);
    out.write(type, 4, 4, 'latin1');
    payload.copy(out, 8);
    return out;
}

function makeCleanPng(extraChunks = []) {
    const magic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = pngChunk('IHDR', Buffer.alloc(13));
    const idat = pngChunk('IDAT', Buffer.from([1, 2, 3]));
    const iend = pngChunk('IEND', Buffer.alloc(0));
    return Buffer.concat([magic, ihdr, ...extraChunks, idat, iend]);
}

function makeCleanDib(width, height, bitDepth, coloursUsed = 0) {
    const alignedRow = (bits) => Math.ceil(bits / 32) * 4;
    const paletteSize = bitDepth <= 8 ? (coloursUsed || 2 ** bitDepth) * 4 : 0;
    const pixelSize = height * (alignedRow(width * bitDepth) + alignedRow(width));
    const buf = Buffer.alloc(40 + paletteSize + pixelSize);
    buf.writeUInt32LE(40, 0);
    buf.writeInt32LE(width, 4);
    buf.writeInt32LE(height * 2, 8);
    buf.writeUInt16LE(1, 12);
    buf.writeUInt16LE(bitDepth, 14);
    buf.writeUInt32LE(0, 16);
    buf.writeUInt32LE(coloursUsed, 32);
    return buf;
}

function makeIcon(entriesSpec) {
    const count = entriesSpec.length;
    const headerSize = 6 + count * 16;
    const header = Buffer.alloc(headerSize);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(count, 4);
    let offset = headerSize;
    const payloads = [];
    entriesSpec.forEach((spec, index) => {
        const start = 6 + index * 16;
        header[start] = spec.widthByte ?? 16;
        header[start + 1] = spec.heightByte ?? 16;
        header[start + 3] = spec.reserved ?? 0;
        header.writeUInt16LE(spec.bitDepth ?? 32, start + 6);
        header.writeUInt32LE(spec.lengthOverride ?? spec.payload.length, start + 8);
        header.writeUInt32LE(spec.offsetOverride ?? offset, start + 12);
        offset += spec.payload.length;
        payloads.push(spec.payload);
    });
    return Buffer.concat([header, ...payloads]);
}

function makeWebp(chunks) {
    const body = Buffer.concat(chunks.map(([type, data, padByte = 0]) => {
        const hdr = Buffer.alloc(8);
        hdr.write(type, 0, 4, 'latin1');
        hdr.writeUInt32LE(data.length, 4);
        const pad = data.length % 2 === 1 ? Buffer.from([padByte]) : Buffer.alloc(0);
        return Buffer.concat([hdr, data, pad]);
    }));
    const riff = Buffer.alloc(12);
    riff.write('RIFF', 0, 4, 'latin1');
    riff.writeUInt32LE(4 + body.length, 4);
    riff.write('WEBP', 8, 4, 'latin1');
    return Buffer.concat([riff, body]);
}

test('isCleanPng covers valid PNG and all malformed/disallowed chunk cases', () => {
    const magic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(isCleanPng(Buffer.from('notpng')), false);
    assert.equal(isCleanPng(magic), false); // no chunks
    assert.equal(isCleanPng(Buffer.concat([magic, Buffer.from([0, 0, 0, 20]), Buffer.from('IHDR'), Buffer.alloc(6)])), false); // truncated chunk
    assert.equal(isCleanPng(Buffer.concat([magic, pngChunk('IDAT', Buffer.alloc(1))])), false); // non-IHDR first
    assert.equal(isCleanPng(Buffer.concat([magic, pngChunk('IHDR', Buffer.alloc(10))])), false); // wrong IHDR length
    assert.equal(isCleanPng(Buffer.concat([magic, pngChunk('IHDR', Buffer.alloc(13)), pngChunk('IEND', Buffer.alloc(0))])), false); // no IDAT
    assert.equal(isCleanPng(Buffer.concat([makeCleanPng(), Buffer.from([1])])), false); // trailing data after IEND
    assert.equal(isCleanPng(makeCleanPng([pngChunk('sRGB', Buffer.alloc(1)), pngChunk('PLTE', Buffer.alloc(3))])), true);
    assert.equal(isCleanPng(makeCleanPng([pngChunk('sRGB', Buffer.alloc(2))])), false); // fixed chunk wrong length
    assert.equal(isCleanPng(makeCleanPng([pngChunk('tEXt', Buffer.from('x'))])), false); // disallowed chunk
    assert.equal(isCleanPng(Buffer.concat([magic, pngChunk('IHDR', Buffer.alloc(13)), pngChunk('IDAT', Buffer.from([1]))])), false); // missing IEND
});

test('nextJpegSegment and isCleanJpeg cover valid JFIF/markers and malformed/EXIF cases', () => {
    // Byte stuffing & restart markers before EOI
    const scanWithStuffingAndRst = Buffer.from([0xff, 0x00, 0x11, 0xff, 0xff, 0xd0, 0x22, 0xff, 0xd9]);
    assert.equal(nextJpegSegment(scanWithStuffingAndRst, 0), 7);
    assert.equal(nextJpegSegment(Buffer.from([0x11, 0x22, 0xff]), 0), -1);

    const jfifPayload = Buffer.from('JFIF\0\x01\x01\x01\x00\x48\x00\x48\x00\x00', 'latin1');
    const validJpeg = Buffer.concat([
        Buffer.from([0xff, 0xd8]),
        Buffer.from([0xff, 0xff, 0xe0, 0x00, 16]), jfifPayload, // includes fill 0xFF byte before APP0
        Buffer.from([0xff, 0xc0, 0x00, 0x04, 0x01, 0x02]),
        Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02]),
        Buffer.from([0xaa, 0xff, 0x00, 0xff, 0xd0, 0xbb]),
        Buffer.from([0xff, 0xff, 0xd9]), // fill byte + EOI
    ]);
    assert.equal(isCleanJpeg(validJpeg), true);

    assert.equal(isCleanJpeg(Buffer.from([0x00, 0xd8])), false); // bad SOI
    assert.equal(isCleanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xd9])), false); // empty JPEG (no frame/data)
    assert.equal(isCleanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xc0])), false); // truncated segment
    assert.equal(isCleanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x01])), false); // length < 2
    assert.equal(isCleanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x20, 0x00])), false); // truncated length
    // Non-standard APP0 (thumbnail / wrong header)
    const badJfif = Buffer.from('JFXX\0\x01\x01\x01\x00\x48\x00\x48\x01\x00', 'latin1');
    assert.equal(isCleanJpeg(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 16]), badJfif])), false);
    // Non-zero thumbnail dims in JFIF
    const jfifThumb = Buffer.from('JFIF\0\x01\x01\x01\x00\x48\x00\x48\x01\x00', 'latin1');
    assert.equal(isCleanJpeg(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 16]), jfifThumb])), false);
    // Disallowed EXIF (0xE1)
    assert.equal(isCleanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x04, 0x45, 0x78])), false);
    // SOS with no subsequent marker
    assert.equal(isCleanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xc2, 0x00, 0x03, 0x00, 0xff, 0xda, 0x00, 0x03, 0x00, 0x11])), false);
    // Loop ends without EOI
    assert.equal(isCleanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x03, 0x00])), false);
});

test('isCleanWebp covers VP8, VP8L, VP8X, padding, and invalid cases', () => {
    assert.equal(isCleanWebp(Buffer.from('short')), false);
    assert.equal(isCleanWebp(makeWebp([['VP8 ', Buffer.from([1, 2, 3, 4])]])), true);
    assert.equal(isCleanWebp(makeWebp([['VP8X', Buffer.from([0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0])], ['ALPH', Buffer.from([0, 0])], ['VP8L', Buffer.from([1, 2])]])), true);
    // Bad padding byte (non-zero on odd chunk)
    assert.equal(isCleanWebp(makeWebp([['VP8 ', Buffer.from([1, 2, 3]), 1]])), false);
    // Good padding byte on odd chunk
    assert.equal(isCleanWebp(makeWebp([['VP8 ', Buffer.from([1, 2, 3]), 0]])), true);
    // Disallowed EXIF chunk
    assert.equal(isCleanWebp(makeWebp([['EXIF', Buffer.from([1, 2])]])), false);
    // VP8X with non-alpha flag bit (0x08 = EXIF)
    assert.equal(isCleanWebp(makeWebp([['VP8X', Buffer.from([0x08, 0, 0, 0, 0, 0, 0, 0, 0, 0])], ['VP8 ', Buffer.from([1, 2])]])), false);
    // VP8X wrong length
    assert.equal(isCleanWebp(makeWebp([['VP8X', Buffer.alloc(8)], ['VP8 ', Buffer.from([1, 2])]])), false);
    // Multiple image chunks
    assert.equal(isCleanWebp(makeWebp([['VP8 ', Buffer.from([1, 2])], ['VP8L', Buffer.from([1, 2])]])), false);
    // Truncated trailing bytes
    const truncated = makeWebp([['VP8 ', Buffer.from([1, 2])]]);
    const extended = Buffer.concat([truncated, Buffer.from([0])]);
    extended.writeUInt32LE(extended.length - 8, 4);
    assert.equal(isCleanWebp(extended), false);
});

test('isCleanDib and isCleanIcon cover PNG/DIB entries, 256x256 encoding, sorting, and all error paths', () => {
    assert.equal(isCleanDib(Buffer.alloc(10), 1, 1, 32), false); // too short
    assert.equal(isCleanDib(Buffer.alloc(40), 1, 1, 12), false); // invalid bitDepth
    const goodDib32 = makeCleanDib(2, 2, 32);
    assert.equal(isCleanDib(goodDib32, 2, 2, 32), true);
    const badHeader = Buffer.from(goodDib32);
    badHeader.writeUInt32LE(44, 0);
    assert.equal(isCleanDib(badHeader, 2, 2, 32), false);
    const badColours = makeCleanDib(2, 2, 4);
    badColours.writeUInt32LE(17, 32); // exceeds 2^4
    assert.equal(isCleanDib(badColours, 2, 2, 4), false);
    assert.equal(isCleanDib(makeCleanDib(2, 2, 8, 2), 2, 2, 8), true);
    assert.equal(isCleanDib(makeCleanDib(2, 2, 4, 0), 2, 2, 4), true); // default 2^bitDepth palette when coloursUsed=0
    assert.equal(isCleanDib(makeCleanDib(2, 2, 32, 1), 2, 2, 32), false); // coloursUsed > 0 for 32-bit

    const png = makeCleanPng();
    // Valid ICO with both DIB and PNG (0 byte = 256)
    const dib256 = makeCleanDib(256, 256, 32);
    assert.equal(isCleanIcon(makeIcon([
        { widthByte: 2, heightByte: 2, bitDepth: 32, payload: goodDib32 },
        { widthByte: 0, heightByte: 0, bitDepth: 32, payload: png },
    ])), true);
    assert.equal(isCleanIcon(makeIcon([
        { widthByte: 0, heightByte: 0, bitDepth: 32, payload: dib256 },
    ])), true);

    // Invalid ICO headers & entries
    assert.equal(isCleanIcon(Buffer.alloc(10)), false);
    const countZero = makeIcon([{ payload: png }]);
    countZero.writeUInt16LE(0, 4);
    assert.equal(isCleanIcon(countZero), false);
    assert.equal(isCleanIcon(makeIcon([{ reserved: 1, payload: png }])), false);
    assert.equal(isCleanIcon(makeIcon([{ offsetOverride: 999, payload: png }])), false);
    assert.equal(isCleanIcon(makeIcon([{ lengthOverride: 0, payload: png }])), false);
    assert.equal(isCleanIcon(makeIcon([{ lengthOverride: png.length + 10, payload: png }])), false);
    assert.equal(isCleanIcon(makeIcon([{ widthByte: 16, heightByte: 16, bitDepth: 32, payload: Buffer.from('garbage') }])), false);
});

test('isCleanFont, imageChecks, pdfOutput, and inspectPdf cover real and error inputs', () => {
    const goodFont = Buffer.alloc(64);
    goodFont.write('wOF2', 0, 4, 'latin1');
    goodFont.writeUInt32BE(64, 8);
    goodFont.writeUInt16BE(5, 12);
    goodFont.writeUInt16BE(0, 14);
    assert.equal(isCleanFont(goodFont), true);

    const badFont = Buffer.from(goodFont);
    badFont[30] = 1; // non-zero reserved/metadata bytes
    assert.equal(isCleanFont(badFont), false);
    assert.equal(isCleanFont(Buffer.alloc(20)), false);

    // Also test remaining edge branches in PNG, JPEG, WebP, DIB, ICO, Font
    const badMagicJpeg = Buffer.from([0xff, 0xd9]);
    assert.equal(isCleanJpeg(badMagicJpeg), false);
    const badMagicJpeg2 = Buffer.from([0x00, 0xd8]);
    assert.equal(isCleanJpeg(badMagicJpeg2), false);
    // JFIF wrong magic at payload start or payload length !== 14
    assert.equal(isCleanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 10, 0, 0, 0, 0, 0, 0, 0, 0])), false);
    assert.equal(isCleanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 16, ...Buffer.from('JFIF\0\x01\x01\x01\x00\x48\x00\x48\x00\x01', 'latin1')])), false);
    // JPEG SOF2 without SOS -> hasFrame && !hasData
    assert.equal(isCleanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xc2, 0x00, 0x02, 0xff, 0xd9])), false);
    // JPEG trailing byte after EOI -> offset + 2 !== length
    const jfifPayload2 = Buffer.from('JFIF\0\x01\x01\x01\x00\x48\x00\x48\x00\x00', 'latin1');
    const jpegWithTrailing = Buffer.concat([
        Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 16]), jfifPayload2,
        Buffer.from([0xff, 0xc0, 0x00, 0x02, 0xff, 0xda, 0x00, 0x02, 0x11, 0xff, 0xd9, 0x00]),
    ]);
    assert.equal(isCleanJpeg(jpegWithTrailing), false);
    // nextJpegSegment reaching end right after repeated 0xFF (marker passes end of buffer)
    assert.equal(nextJpegSegment(Buffer.from([0xff, 0xff]), 0), 1);
    assert.equal(nextJpegSegment(Buffer.from([0xff, 0x00]), 0), -1);

    // WebP bad RIFF / WEBP / size mismatch / zero imageCount
    assert.equal(isCleanWebp(Buffer.from('XXXX\x04\0\0\0WEBP')), false);
    assert.equal(isCleanWebp(Buffer.from('RIFF\x04\0\0\0XXXX')), false);
    assert.equal(isCleanWebp(Buffer.from('RIFF\x99\0\0\0WEBP')), false);
    assert.equal(isCleanWebp(makeWebp([['ALPH', Buffer.from([0, 0])]])), false);
    // WebP chunk extending past buffer
    const overChunk = makeWebp([['VP8 ', Buffer.from([1, 2])]]);
    overChunk.writeUInt32LE(99, 16);
    assert.equal(isCleanWebp(overChunk), false);

    // DIB edge branches: width, height*2, planes!=1, bitDepth mismatch, compression!=0
    const badDibW = makeCleanDib(2, 2, 32); badDibW.writeInt32LE(3, 4);
    assert.equal(isCleanDib(badDibW, 2, 2, 32), false);
    const badDibH = makeCleanDib(2, 2, 32); badDibH.writeInt32LE(2, 8);
    assert.equal(isCleanDib(badDibH, 2, 2, 32), false);
    const badDibPlanes = makeCleanDib(2, 2, 32); badDibPlanes.writeUInt16LE(2, 12);
    assert.equal(isCleanDib(badDibPlanes, 2, 2, 32), false);
    const badDibBpp = makeCleanDib(2, 2, 32); badDibBpp.writeUInt16LE(24, 14);
    assert.equal(isCleanDib(badDibBpp, 2, 2, 32), false);
    const badDibComp = makeCleanDib(2, 2, 32); badDibComp.writeUInt32LE(1, 16);
    assert.equal(isCleanDib(badDibComp, 2, 2, 32), false);

    const png = makeCleanPng();
    // ICO bad reserved=0 / type != 1 / headerSize > length
    const icoBadSig = makeIcon([{ payload: png }]); icoBadSig.writeUInt16LE(1, 0);
    assert.equal(isCleanIcon(icoBadSig), false);
    const icoBadType = makeIcon([{ payload: png }]); icoBadType.writeUInt16LE(2, 2);
    assert.equal(isCleanIcon(icoBadType), false);
    const icoHeaderTooBig = makeIcon([{ payload: png }]); icoHeaderTooBig.writeUInt16LE(50, 4);
    assert.equal(isCleanIcon(icoHeaderTooBig), false);

    // Font edge cases
    const badSizeFont = Buffer.alloc(64);
    badSizeFont.write('wOF2', 0, 4, 'latin1'); badSizeFont.writeUInt32BE(32, 8);
    assert.equal(isCleanFont(badSizeFont), false);
    const zeroTablesFont = Buffer.alloc(64);
    zeroTablesFont.write('wOF2', 0, 4, 'latin1'); zeroTablesFont.writeUInt32BE(64, 8);
    assert.equal(isCleanFont(zeroTablesFont), false);
    const nonZeroReservedFont = Buffer.alloc(64);
    nonZeroReservedFont.write('wOF2', 0, 4, 'latin1'); nonZeroReservedFont.writeUInt32BE(64, 8);
    nonZeroReservedFont.writeUInt16BE(1, 12); nonZeroReservedFont.writeUInt16BE(1, 14);
    assert.equal(isCleanFont(nonZeroReservedFont), false);

    assert.equal(imageChecks['.jpeg'], isCleanJpeg);
    assert.throws(() => pdfOutput('pdftotext', ['/nonexistent/missing.pdf', '-']));

    const samplePdf = path.resolve(__dirname, '..', 'assets', 'pdf', 'Denis-Stepulenok-CV-EN.pdf');
    const info = inspectPdf(samplePdf);
    assert.equal(info.validText, true);
    assert.equal(info.activeContent, false);
    assert.ok(info.links.length > 0);

    // Cover fallback when pdfinfo -url emits an unmatched link row and active attachments
    const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfshim-'));
    const origPath = process.env.PATH;
    try {
        fs.writeFileSync(path.join(binDir, 'pdftotext'), '#!/bin/sh\necho "clean text"\n', { mode: 0o755 });
        fs.writeFileSync(path.join(binDir, 'pdfinfo'), '#!/bin/sh\necho "Page  Type  URL"\necho "unmatched line"\n', { mode: 0o755 });
        fs.writeFileSync(path.join(binDir, 'pdfdetach'), '#!/bin/sh\necho "1 embedded file"\n', { mode: 0o755 });
        process.env.PATH = `${binDir}${path.delimiter}${origPath}`;
        const shimmed = inspectPdf(samplePdf);
        assert.deepEqual(shimmed.links, ['']);
        assert.equal(shimmed.activeContent, true);
    } finally {
        process.env.PATH = origPath;
        fs.rmSync(binDir, { recursive: true, force: true });
    }
});
