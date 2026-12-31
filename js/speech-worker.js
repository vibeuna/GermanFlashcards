/* Single-threaded TinyASR worker. Language is always passed in by the page. */
'use strict';

let MEM = null;
let api = null;
let models = 0;
let vadBytes = null;

function mem() {
    return new Uint8Array(MEM.buffer);
}

function readCString(ptr) {
    if (!ptr) return '';
    const bytes = mem();
    let end = ptr;
    while (bytes[end]) end++;
    return new TextDecoder().decode(bytes.slice(ptr, end));
}

function putBytes(bytes) {
    const ptr = api.tinyasr_alloc(bytes.length);
    mem().set(bytes, ptr);
    return [ptr, bytes.length];
}

function putCString(text) {
    return putBytes(new TextEncoder().encode(String(text) + '\0'));
}

function freeBuf(buf) {
    api.tinyasr_dealloc(buf[0], buf[1]);
}

function withPcm(pcm, fn) {
    const ptr = api.tinyasr_alloc(pcm.length * 4);
    new Float32Array(MEM.buffer, ptr, pcm.length).set(pcm);
    try {
        return fn(ptr);
    } finally {
        api.tinyasr_dealloc(ptr, pcm.length * 4);
    }
}

function wordsToText(words) {
    let out = '';
    (words || []).forEach(function (word, index) {
        const piece = word && word.text ? String(word.text) : '';
        if (!piece || piece === '\n' || piece === '\n\n') {
            if (piece) out += piece;
            return;
        }
        if (index && !word.join && out && !/\s$/.test(out)) out += ' ';
        out += piece;
    });
    return out.replace(/[ \t]+\n/g, '\n').trim();
}

async function instantiate(wasmBytes) {
    const module = await WebAssembly.compile(wasmBytes);
    const instance = await WebAssembly.instantiate(module, {
        env: {
            now: function () { return performance.now() / 1000; }
        }
    });
    api = instance.exports;
    MEM = api.memory;
}

function loadModel(modelBytes) {
    if (models) return;
    const asr = putBytes(new Uint8Array(modelBytes));
    const vad = putBytes(vadBytes);
    const err = api.tinyasr_alloc(512);
    mem()[err] = 0;
    const loaded = api.tinyasr_load(asr[0], asr[1], vad[0], vad[1], err, 512);
    freeBuf(asr);
    freeBuf(vad);
    const message = readCString(err);
    api.tinyasr_dealloc(err, 512);
    if (!loaded) throw new Error(message || 'Could not load the German speech model');
    models = loaded;

    const langs = [];
    const count = api.tinyasr_lang_count(models);
    for (let i = 0; i < count; i++) langs.push(readCString(api.tinyasr_lang(models, i)));
    if (langs.indexOf('de') === -1) {
        throw new Error('The downloaded model does not include German');
    }
}

function transcribe(pcm, lang) {
    if (lang !== 'de') throw new Error('Recognition is locked to German');
    if (!models) throw new Error('Speech model is not loaded');
    const langBuf = putCString('de');
    const err = api.tinyasr_alloc(512);
    mem()[err] = 0;
    const file = api.tinyasr_file_new(models, langBuf[0], 1, err, 512);
    const message = readCString(err);
    freeBuf(langBuf);
    api.tinyasr_dealloc(err, 512);
    if (!file) throw new Error(message || 'Could not start German recognition');

    const words = [];
    function drain() {
        for (let raw = api.tinyasr_file_next(file); raw; raw = api.tinyasr_file_next(file)) {
            const piece = JSON.parse(readCString(raw));
            if (Array.isArray(piece)) words.push.apply(words, piece);
        }
    }

    const started = performance.now();
    for (let offset = 0; offset < pcm.length; offset += 80000) {
        const chunk = pcm.subarray(offset, Math.min(offset + 80000, pcm.length));
        withPcm(chunk, function (ptr) { api.tinyasr_file_push(file, ptr, chunk.length); });
        drain();
    }
    api.tinyasr_file_finish(file);
    drain();
    const usedLang = readCString(api.tinyasr_file_lang(file));
    api.tinyasr_file_free(file);
    if (usedLang && usedLang !== 'de') {
        throw new Error('Recognizer did not stay on German');
    }
    return {
        text: wordsToText(words),
        lang: 'de',
        ms: performance.now() - started,
        audioSec: pcm.length / 16000
    };
}

self.onmessage = async function (event) {
    const msg = event.data || {};
    try {
        if (msg.type === 'init') {
            vadBytes = new Uint8Array(msg.vad);
            await instantiate(msg.wasm);
            self.postMessage({ type: 'ready' });
            return;
        }
        if (msg.type === 'model') {
            loadModel(msg.model);
            self.postMessage({ type: 'loaded' });
            return;
        }
        if (msg.type === 'transcribe') {
            const pcm = msg.pcm instanceof Float32Array ? msg.pcm : new Float32Array(msg.pcm);
            const result = transcribe(pcm, msg.lang);
            self.postMessage({ type: 'result', id: msg.id, result: result });
        }
    } catch (err) {
        self.postMessage({
            type: 'error',
            id: msg.id,
            text: String(err && err.message ? err.message : err)
        });
    }
};
