/* On-device German dictation for lesson free-text fields. */
(function () {
    'use strict';

    const CACHE_NAME = 'german-flashcards-asr-v1';
    const CONSENT_KEY = 'germanFlashcardsSpeechConsent';
    const MODEL_REV = '0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239';
    const MODEL_BASE = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/' + MODEL_REV + '/models/';
    const MODEL_URL = MODEL_BASE + 'fr-de.tzf.gz';
    const VAD_URL = MODEL_BASE + 'silero_vad.onnx.gz';
    const MODEL_BYTES = 32274593;
    const VAD_BYTES = 1936861;
    const MAX_RECORD_MS = 120000;
    const LANG = 'de';

    const state = {
        worker: null,
        ready: null,
        modelReady: false,
        recording: null,
        activeField: null,
        cursor: null,
        busy: false
    };

    function $(id) {
        return document.getElementById(id);
    }

    function formatBytes(bytes) {
        const mb = bytes / (1024 * 1024);
        return mb.toFixed(1) + ' MB';
    }

    function supported() {
        return !!(
            window.WebAssembly &&
            window.Worker &&
            window.AudioContext &&
            window.AudioWorkletNode &&
            navigator.mediaDevices &&
            navigator.mediaDevices.getUserMedia &&
            window.DecompressionStream &&
            window.caches
        );
    }

    function setStatus(fieldKey, text, kind, detail) {
        document.querySelectorAll('[data-speech-status="' + fieldKey + '"]').forEach(function (el) {
            el.textContent = text || '';
            el.dataset.kind = kind || '';
            el.hidden = !text;
        });
        document.querySelectorAll('[data-speech-detail="' + fieldKey + '"]').forEach(function (el) {
            el.textContent = detail || '';
            el.hidden = !detail;
        });
    }

    function setMicState(fieldKey, mode) {
        document.querySelectorAll('[data-dictate="' + fieldKey + '"]').forEach(function (btn) {
            btn.dataset.mode = mode;
            btn.classList.toggle('is-recording', mode === 'recording');
            btn.setAttribute('aria-pressed', mode === 'recording' ? 'true' : 'false');
            if (mode === 'recording') btn.textContent = 'Stop';
            else if (mode === 'busy') btn.textContent = '…';
            else btn.textContent = 'Mic';
            btn.disabled = mode === 'busy';
        });
    }

    function fieldElement(fieldKey) {
        return document.querySelector('[data-speech-field="' + fieldKey + '"]');
    }

    async function gunzip(buffer) {
        const bytes = new Uint8Array(buffer);
        if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return buffer;
        const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
        return new Response(stream).arrayBuffer();
    }

    async function cachedBuffer(url) {
        const cache = await caches.open(CACHE_NAME);
        const hit = await cache.match(url);
        if (!hit) return null;
        return hit.arrayBuffer();
    }

    async function download(url, expectedBytes, onProgress) {
        const cached = await cachedBuffer(url);
        if (cached) {
            onProgress(cached.byteLength, cached.byteLength, true);
            return cached;
        }
        if (!navigator.onLine) {
            throw new Error('The German speech model is not on this device yet, and you are offline.');
        }
        const response = await fetch(url);
        if (!response.ok) throw new Error('Download failed (' + response.status + ')');
        const total = Number(response.headers.get('content-length')) || expectedBytes;
        const reader = response.body && response.body.getReader ? response.body.getReader() : null;
        let buffer;
        if (!reader) {
            buffer = await response.arrayBuffer();
            onProgress(buffer.byteLength, total, false);
        } else {
            const parts = [];
            let got = 0;
            onProgress(0, total, false);
            for (;;) {
                const step = await reader.read();
                if (step.done) break;
                parts.push(step.value);
                got += step.value.length;
                onProgress(got, total, false);
            }
            buffer = await new Blob(parts).arrayBuffer();
        }
        const cache = await caches.open(CACHE_NAME);
        await cache.put(url, new Response(buffer.slice(0), {
            headers: { 'Content-Type': 'application/gzip', 'Content-Length': String(buffer.byteLength) }
        }));
        return buffer;
    }

    function workerCall(message, transfer) {
        return new Promise(function (resolve, reject) {
            const worker = state.worker;
            function onMessage(event) {
                const data = event.data || {};
                if (message.id && data.id && data.id !== message.id) return;
                if (data.type === 'error') {
                    worker.removeEventListener('message', onMessage);
                    reject(new Error(data.text || 'Speech worker failed'));
                    return;
                }
                if (
                    (message.type === 'init' && data.type === 'ready') ||
                    (message.type === 'model' && data.type === 'loaded') ||
                    (message.type === 'transcribe' && data.type === 'result')
                ) {
                    worker.removeEventListener('message', onMessage);
                    resolve(data);
                }
            }
            worker.addEventListener('message', onMessage);
            worker.postMessage(message, transfer || []);
        });
    }

    async function pickWasm() {
        const relaxed = await fetch('./vendor/tinyasr/tinyasr-relaxed.wasm').then(function (res) {
            if (!res.ok) return null;
            return res.arrayBuffer();
        }).catch(function () { return null; });
        if (relaxed && WebAssembly.validate(relaxed)) return relaxed;
        const plain = await fetch('./vendor/tinyasr/tinyasr.wasm');
        if (!plain.ok) throw new Error('Could not load the speech runtime');
        const bytes = await plain.arrayBuffer();
        if (!WebAssembly.validate(bytes)) {
            throw new Error('This browser cannot run the speech runtime');
        }
        return bytes;
    }

    async function ensureEngine(onProgress) {
        if (state.modelReady) return;
        if (state.ready) return state.ready;
        state.ready = (async function () {
            onProgress(
                'Downloading the voice detector and German model… 0 MB / ' + formatBytes(MODEL_BYTES + VAD_BYTES),
                0,
                MODEL_BYTES + VAD_BYTES
            );
            const vadGz = await download(VAD_URL, VAD_BYTES, function (got, total) {
                onProgress('Downloading voice detector… ' + formatBytes(got) + ' / ' + formatBytes(total), got, total);
            });
            const modelGz = await download(MODEL_URL, MODEL_BYTES, function (got, total, fromCache) {
                const label = fromCache ? 'Loading cached German model… ' : 'Downloading German model… ';
                onProgress(label + formatBytes(got) + ' / ' + formatBytes(total), VAD_BYTES + got, VAD_BYTES + total);
            });
            onProgress('Preparing German speech recognition…', MODEL_BYTES + VAD_BYTES, MODEL_BYTES + VAD_BYTES);
            const wasm = await pickWasm();
            const vad = await gunzip(vadGz);
            const model = await gunzip(modelGz);
            if (!state.worker) state.worker = new Worker('./js/speech-worker.js');
            await workerCall({ type: 'init', wasm: wasm, vad: vad }, [wasm, vad]);
            await workerCall({ type: 'model', model: model }, [model]);
            state.modelReady = true;
        })().catch(function (err) {
            state.ready = null;
            state.modelReady = false;
            throw err;
        });
        return state.ready;
    }

    function hasConsent() {
        try { return localStorage.getItem(CONSENT_KEY) === 'yes'; } catch (err) { return false; }
    }

    function saveConsent() {
        try { localStorage.setItem(CONSENT_KEY, 'yes'); } catch (err) { /* private mode */ }
    }

    async function modelCached() {
        const model = await cachedBuffer(MODEL_URL);
        const vad = await cachedBuffer(VAD_URL);
        return !!(model && vad);
    }

    function askConsent() {
        return new Promise(function (resolve) {
            const box = $('speechConsent');
            const size = $('speechConsentSize');
            if (size) {
                size.textContent = formatBytes(MODEL_BYTES) + ' for the French/German model, plus ' +
                    formatBytes(VAD_BYTES) + ' for the voice detector (' +
                    formatBytes(MODEL_BYTES + VAD_BYTES) + ' total).';
            }
            box.hidden = false;
            function done(ok) {
                box.hidden = true;
                $('speechConsentYes').removeEventListener('click', onYes);
                $('speechConsentNo').removeEventListener('click', onNo);
                resolve(ok);
            }
            function onYes() { saveConsent(); done(true); }
            function onNo() { done(false); }
            $('speechConsentYes').addEventListener('click', onYes);
            $('speechConsentNo').addEventListener('click', onNo);
        });
    }

    function insertTranscript(field, text) {
        const start = state.cursor && state.cursor.field === field ? state.cursor.start : (field.selectionStart || 0);
        const end = state.cursor && state.cursor.field === field ? state.cursor.end : (field.selectionEnd || start);
        const before = field.value.slice(0, start);
        const after = field.value.slice(end);
        const lead = before && !/\s$/.test(before) && !/^[.,!?;:]/.test(text) ? ' ' : '';
        const tail = after && !/^\s/.test(after) && !/\s$/.test(text) ? ' ' : '';
        const chunk = lead + text + tail;
        field.value = before + chunk + after;
        const pos = before.length + chunk.length;
        field.focus();
        if (field.setSelectionRange) field.setSelectionRange(pos, pos);
        field.dispatchEvent(new Event('input', { bubbles: true }));
    }

    function resampleHint() {
        return 'You can still type. On a phone, the keyboard dictation key is another way to enter German.';
    }

    function deniedGuidance() {
        return 'On iPhone, open Settings > Apps > Chrome or Safari > Microphone and turn it on. In Safari, tap aA > Website Settings and allow the microphone. On Android, open the site settings from the address bar and allow Microphone. Then reload and tap Mic again.';
    }

    function describeMicError(err) {
        const name = (err && err.name) || 'Error';
        const detail = 'Error: ' + name;
        if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            return {
                text: 'This page cannot use the microphone. Open it over HTTPS in the browser, not inside another app. ' + resampleHint(),
                detail: detail
            };
        }
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
            return {
                text: 'Microphone access was denied. ' + deniedGuidance() + ' ' + resampleHint(),
                detail: detail
            };
        }
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
            return { text: 'No microphone was found. ' + resampleHint(), detail: detail };
        }
        if (name === 'NotReadableError' || name === 'TrackStartError') {
            return {
                text: 'The microphone is busy or could not be started. Close other apps that use it, then try again. ' + resampleHint(),
                detail: detail
            };
        }
        if (name === 'SecurityError') {
            return {
                text: 'The browser blocked microphone access for this page. ' + deniedGuidance() + ' ' + resampleHint(),
                detail: detail
            };
        }
        if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
            return { text: 'This microphone could not be opened with the requested settings. ' + resampleHint(), detail: detail };
        }
        if (name === 'AbortError') {
            return { text: 'Microphone access was interrupted. Tap Mic again. ' + resampleHint(), detail: detail };
        }
        return {
            text: 'Could not start the microphone. ' + ((err && err.message) || '') + ' ' + resampleHint(),
            detail: detail
        };
    }

    function isDenied(err) {
        const name = err && err.name;
        return name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError';
    }

    // getUserMedia and AudioContext.resume must start in the Mic tap, before any await.
    // WebKit drops that tap's user activation after an await, including the cache check,
    // the download dialog, and the model download. This code does not call
    // navigator.permissions.query.
    function beginCaptureFromTap() {
        const ctx = new AudioContext();
        const resumed = ctx.state === 'suspended' ? ctx.resume() : Promise.resolve();
        const streamPromise = navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        }).catch(function (err) {
            if (isDenied(err)) throw err;
            return navigator.mediaDevices.getUserMedia({ audio: true });
        });
        return { ctx: ctx, resumed: resumed, streamPromise: streamPromise };
    }

    function stopStream(stream) {
        if (!stream) return;
        stream.getTracks().forEach(function (track) { track.stop(); });
    }

    function releaseCapture(capture) {
        if (!capture) return;
        capture.streamPromise.then(stopStream).catch(function () {});
        try { capture.ctx.close(); } catch (err) { /* already closed */ }
    }

    async function openMic(onChunk, capture) {
        const ctx = capture.ctx;
        const resumed = capture.resumed;
        const stream = await capture.streamPromise;
        await resumed;
        const processor = 'class P extends AudioWorkletProcessor{constructor(){super();this.r=sampleRate/16000;this.t=0;this.p=0;this.q=0;this.o=[]}' +
            'process(i){const c=i[0]&&i[0][0];if(!c)return true;const r=this.r,n=c.length,x=new Float32Array(n);' +
            'for(let j=0;j<n;j++){const a=j>0?c[j-1]:this.p,b=c[j],d=j+1<n?c[j+1]:c[j];x[j]=r>=2?(a+b+d)/3:b}' +
            'let t=this.t;while(t<n-1){const k=Math.floor(t),f=t-k,a=k<0?this.q:x[k];this.o.push(a+(x[k+1]-a)*f);t+=r}' +
            'this.t=t-n;this.p=c[n-1];this.q=x[n-1];' +
            'if(this.o.length>=640){const o=Float32Array.from(this.o);this.o=[];this.port.postMessage(o,[o.buffer])}return true}}' +
            'registerProcessor("german-dictation",P)';
        const url = URL.createObjectURL(new Blob([processor], { type: 'text/javascript' }));
        try {
            await ctx.audioWorklet.addModule(url);
        } finally {
            URL.revokeObjectURL(url);
        }
        const source = ctx.createMediaStreamSource(stream);
        const node = new AudioWorkletNode(ctx, 'german-dictation');
        node.port.onmessage = function (event) { onChunk(event.data); };
        source.connect(node);
        if (ctx.state === 'suspended') await ctx.resume();
        return { stream: stream, ctx: ctx, node: node };
    }

    function showMicError(fieldKey, err) {
        const mapped = describeMicError(err);
        setStatus(fieldKey, mapped.text.trim(), 'error', mapped.detail);
    }

    function closeMic(mic) {
        if (!mic) return;
        try { mic.node.port.onmessage = null; } catch (err) { /* already closed */ }
        mic.stream.getTracks().forEach(function (track) { track.stop(); });
        mic.ctx.close();
    }

    function joinChunks(chunks) {
        const length = chunks.reduce(function (sum, chunk) { return sum + chunk.length; }, 0);
        const pcm = new Float32Array(length);
        let offset = 0;
        chunks.forEach(function (chunk) {
            pcm.set(chunk, offset);
            offset += chunk.length;
        });
        return pcm;
    }

    async function transcribePcm(pcm) {
        const id = String(Date.now()) + Math.random();
        const copy = pcm.slice();
        const reply = await workerCall({ type: 'transcribe', id: id, pcm: copy, lang: LANG }, [copy.buffer]);
        return reply.result;
    }

    async function decodeToPcm(arrayBuffer) {
        const ctx = new AudioContext();
        const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
        await ctx.close();
        const frames = Math.ceil(decoded.duration * 16000);
        const offline = new OfflineAudioContext(1, frames, 16000);
        const source = offline.createBufferSource();
        source.buffer = decoded;
        source.connect(offline.destination);
        source.start();
        const rendered = await offline.startRendering();
        return rendered.getChannelData(0).slice();
    }

    async function prepare(fieldKey) {
        if (!supported()) {
            setStatus(fieldKey, 'Speech recognition is not available in this browser. ' + resampleHint(), 'error');
            return false;
        }
        const cached = await modelCached();
        if (!cached && !hasConsent()) {
            const agreed = await askConsent();
            if (!agreed) {
                setStatus(fieldKey, 'Download skipped. You can still type. ' + resampleHint(), 'info');
                return false;
            }
        }
        setMicState(fieldKey, 'busy');
        await ensureEngine(function (text) {
            setStatus(fieldKey, text, 'download');
        });
        return true;
    }

    async function startRecording(fieldKey, capture) {
        const field = fieldElement(fieldKey);
        if (!field) {
            releaseCapture(capture);
            return;
        }
        state.cursor = {
            field: field,
            start: field.selectionStart == null ? field.value.length : field.selectionStart,
            end: field.selectionEnd == null ? field.value.length : field.selectionEnd
        };
        state.busy = true;
        let stream = null;
        try {
            setStatus(fieldKey, 'Waiting for microphone permission…', 'info');
            stream = await capture.streamPromise;
            const ready = await prepare(fieldKey);
            if (!ready) {
                stopStream(stream);
                try { capture.ctx.close(); } catch (err) { /* already closed */ }
                return;
            }
            const chunks = [];
            const mic = await openMic(function (chunk) { chunks.push(chunk); }, capture);
            const timer = setTimeout(function () { stopRecording(); }, MAX_RECORD_MS);
            state.recording = { fieldKey: fieldKey, mic: mic, chunks: chunks, timer: timer };
            state.activeField = fieldKey;
            setMicState(fieldKey, 'recording');
            setStatus(fieldKey, 'Recording German… tap Stop when you finish.', 'recording');
        } catch (err) {
            stopStream(stream);
            try { capture.ctx.close(); } catch (closeErr) { /* already closed */ }
            showMicError(fieldKey, err);
            setMicState(fieldKey, 'idle');
        } finally {
            state.busy = false;
        }
    }

    async function stopRecording() {
        const rec = state.recording;
        if (!rec) return;
        state.recording = null;
        clearTimeout(rec.timer);
        closeMic(rec.mic);
        setMicState(rec.fieldKey, 'busy');
        setStatus(rec.fieldKey, 'Transcribing German on this device…', 'transcribing');
        try {
            const pcm = joinChunks(rec.chunks);
            if (pcm.length < 1600) throw new Error('The recording was too short.');
            const result = await transcribePcm(pcm);
            const field = fieldElement(rec.fieldKey);
            if (!result.text) {
                setStatus(rec.fieldKey, 'No German speech was recognized. Try again, or type instead.', 'error');
            } else if (field) {
                insertTranscript(field, result.text);
                if (window.TodayApp && window.TodayApp.markSpoken) {
                    window.TodayApp.markSpoken(rec.fieldKey);
                }
                const speed = result.audioSec > 0 ? (result.audioSec / (result.ms / 1000)) : 0;
                setStatus(
                    rec.fieldKey,
                    'Inserted German transcript. Edit it before sharing. ' +
                        result.ms.toFixed(0) + ' ms for ' + result.audioSec.toFixed(1) + ' s' +
                        (speed ? ' (' + speed.toFixed(1) + '× real time).' : '.'),
                    'ok'
                );
                state.lastResult = result;
            }
        } catch (err) {
            setStatus(rec.fieldKey, 'Transcription failed. ' + (err && err.message ? err.message : '') + ' You can still type.', 'error');
        } finally {
            setMicState(rec.fieldKey, 'idle');
            state.activeField = null;
            state.busy = false;
        }
    }

    function onMicClick(event) {
        const btn = event.currentTarget;
        const fieldKey = btn.getAttribute('data-dictate');
        if (state.recording && state.recording.fieldKey === fieldKey) {
            stopRecording();
            return;
        }
        if (state.recording) stopRecording();
        if (state.busy) return;
        if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            showMicError(fieldKey, { name: 'SecurityError', message: 'Microphone API unavailable' });
            return;
        }
        // Ask during this tap. Consent, cache reads, and the model download happen after.
        const capture = beginCaptureFromTap();
        startRecording(fieldKey, capture);
    }

    function bindLesson() {
        if (state.recording) stopRecording();
        document.querySelectorAll('[data-dictate]').forEach(function (btn) {
            btn.addEventListener('click', onMicClick);
            const key = btn.getAttribute('data-dictate');
            if (!supported()) {
                btn.disabled = true;
                setStatus(key, 'Speech recognition is not available in this browser. ' + resampleHint(), 'info');
            } else {
                setMicState(key, 'idle');
            }
        });
        document.querySelectorAll('[data-speech-field]').forEach(function (field) {
            field.addEventListener('focus', function () {
                state.cursor = {
                    field: field,
                    start: field.selectionStart == null ? field.value.length : field.selectionStart,
                    end: field.selectionEnd == null ? field.value.length : field.selectionEnd
                };
            });
        });
    }

    window.SpeechDictation = {
        bindLesson: bindLesson,
        supported: supported,
        transcribePcm: transcribePcm,
        decodeToPcm: decodeToPcm,
        ensureEngine: function () {
            return ensureEngine(function () {});
        },
        modelCached: modelCached,
        lastResult: function () { return state.lastResult || null; },
        cacheName: CACHE_NAME,
        modelUrl: MODEL_URL,
        vadUrl: VAD_URL,
        downloadBytes: MODEL_BYTES + VAD_BYTES
    };
})();
