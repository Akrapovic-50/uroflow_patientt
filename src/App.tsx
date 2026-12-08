import React, { useState, useRef, useEffect } from 'react';
import { Mic, Square, CheckCircle2, Globe, Volume2, Download, ShieldCheck } from 'lucide-react';

type Lang = 'fr' | 'darija';

const TEXT = {
  fr: {
    title: 'UroFlow Maison',
    subtitle: 'Enregistrement simple à domicile',
    consentTitle: 'Avant de commencer',
    consentText:
      "Cet enregistrement sert uniquement à l'étude médicale. L'audio est enregistré localement sur votre téléphone sans aucune donnée personnelle.",
    consentBtn: "J'accepte et je continue",
    codeLabel: 'Votre code participant (donné par le médecin)',
    codePlaceholder: 'Ex: P012',
    placePhone: 'Posez le téléphone à ~50 cm des toilettes, micro vers le bas.',
    startBtn: 'DÉMARRER',
    recording: 'Enregistrement en cours...',
    recordingHint: 'Uriner normalement. Appuyez sur TERMINER dès que vous avez fini.',
    stopBtn: 'TERMINER',
    doneTitle: 'Merci ! Enregistrement sauvegardé',
    doneSub: 'Vous pouvez faire un autre enregistrement plus tard ou télécharger le fichier pour le médecin.',
    downloadBtn: 'Télécharger l’enregistrement (.WAV)',
    newBtn: 'Nouvel enregistrement',
    savedCount: 'Enregistrements sur ce téléphone :',
  },
  darija: {
    title: 'UroFlow الدار',
    subtitle: 'تسجيل ساهل فالدار',
    consentTitle: 'قبل ما تبدا',
    consentText:
      'هاد التسجيل خاص غير بالبحث الطبي. الصوت كيتسجل غير فالتيليفون ديالك بلا حتى شي معلومة شخصية.',
    consentBtn: 'موافق، نبداو',
    codeLabel: 'الكود ديالك (اللي عطاك الطبيب)',
    codePlaceholder: 'مثال: P012',
    placePhone: 'حط التيليفون على بعد 50 سنتيم من المرحاض، والميكرو لتحت.',
    startBtn: 'بدا التسجيل',
    recording: 'التسجيل خدام دابا...',
    recordingHint: 'تبول بشكل عادي. ملي تسالي ورك على ساليت.',
    stopBtn: 'ساليت',
    doneTitle: 'شكراً! التسجيل تسجل بنجاح',
    doneSub: 'تقدر تعاود تسجيل آخر من بعد أو تيليشارجي الملف باش تصيفطو للطبيب.',
    downloadBtn: 'تيليشارجي التسجيل (.WAV)',
    newBtn: 'تسجيل جديد',
    savedCount: 'عدد التسجيلات فهاد التيليفون:',
  },
};

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export default function App() {
  const [lang, setLang] = useState<Lang>('darija');
  const [consented, setConsented] = useState(false);
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'ready' | 'recording' | 'done'>('ready');
  const [seconds, setSeconds] = useState(0);
  const [lastUrl, setLastUrl] = useState<string | null>(null);
  const [lastFilename, setLastFilename] = useState('');
  const [count, setCount] = useState(0);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Float32Array[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  const t = TEXT[lang];
  const isRtl = lang === 'darija';

  useEffect(() => {
    if (step !== 'recording') return;
    const timer = setInterval(() => {
      setSeconds((s) => {
        if (s >= 179) {
          stopRecording();
          return 180;
        }
        return s + 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [step]);

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      streamRef.current = stream;
      const ctx = new AudioContext({ sampleRate: 44100 });
      audioCtxRef.current = ctx;
      chunksRef.current = [];

      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (e) => {
        chunksRef.current.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      };
      source.connect(processor);
      processor.connect(ctx.destination);

      setSeconds(0);
      setStep('recording');
    } catch {
      alert(lang === 'darija' ? 'عافاك عطي الإذن للميكروفون' : 'Veuillez autoriser le microphone.');
    }
  };

  const stopRecording = () => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    const sampleRate = audioCtxRef.current?.sampleRate || 44100;
    audioCtxRef.current?.close();

    const totalLen = chunksRef.current.reduce((acc, c) => acc + c.length, 0);
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const c of chunksRef.current) {
      merged.set(c, offset);
      offset += c.length;
    }

    const wavBlob = encodeWav(merged, sampleRate);
    const url = URL.createObjectURL(wavBlob);
    const cleanCode = (code.trim() || 'PATIENT').replace(/[^a-zA-Z0-9_-]/g, '');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

    setLastUrl(url);
    setLastFilename(`${cleanCode}_${stamp}.wav`);
    setCount((c) => c + 1);
    setStep('done');
  };

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      className="min-h-screen bg-slate-950 text-slate-50 flex flex-col justify-between p-5 max-w-md mx-auto"
    >
      {/* Header + Language Toggle */}
      <header className="flex items-center justify-between border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-sky-400">{t.title}</h1>
          <p className="text-sm text-slate-400">{t.subtitle}</p>
        </div>
        <button
          onClick={() => setLang(lang === 'darija' ? 'fr' : 'darija')}
          className="flex items-center gap-2 bg-slate-800 hover:bg-slate-700 px-3 py-2 rounded-xl text-sm font-semibold border border-slate-700"
        >
          <Globe className="w-4 h-4 text-sky-400" />
          {lang === 'darija' ? 'Français' : 'الدارجة'}
        </button>
      </header>

      {/* Main Content */}
      <main className="my-auto py-6">
        {!consented ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
            <div className="flex items-center gap-3 text-emerald-400">
              <ShieldCheck className="w-8 h-8 shrink-0" />
              <h2 className="text-xl font-bold">{t.consentTitle}</h2>
            </div>
            <p className="text-slate-300 leading-relaxed text-base">{t.consentText}</p>
            <button
              onClick={() => setConsented(true)}
              className="w-full py-4 rounded-2xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-lg shadow-lg"
            >
              {t.consentBtn}
            </button>
          </div>
        ) : step === 'ready' ? (
          <div className="space-y-6">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
              <label className="block text-sm font-semibold text-slate-300">{t.codeLabel}</label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder={t.codePlaceholder}
                className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-lg font-mono focus:outline-none focus:border-sky-400"
              />
            </div>

            <div className="bg-sky-950/40 border border-sky-800/60 rounded-2xl p-4 flex items-center gap-3">
              <Volume2 className="w-7 h-7 text-sky-400 shrink-0" />
              <p className="text-sm text-sky-100 leading-relaxed">{t.placePhone}</p>
            </div>

            <button
              onClick={startRecording}
              className="w-full py-7 rounded-3xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-2xl flex items-center justify-center gap-3 shadow-xl active:scale-95 transition"
            >
              <Mic className="w-8 h-8" />
              {t.startBtn}
            </button>
          </div>
        ) : step === 'recording' ? (
          <div className="bg-slate-900 border-2 border-rose-500/70 rounded-3xl p-6 text-center space-y-6">
            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-rose-500/20 text-rose-400 font-semibold text-sm animate-pulse">
              ● {t.recording}
            </div>
            <div className="text-5xl font-mono font-bold text-white">
              {String(Math.floor(seconds / 60)).padStart(2, '0')}:
              {String(seconds % 60).padStart(2, '0')}
            </div>
            <p className="text-slate-300 text-base">{t.recordingHint}</p>
            <button
              onClick={stopRecording}
              className="w-full py-7 rounded-3xl bg-rose-600 hover:bg-rose-500 text-white font-extrabold text-2xl flex items-center justify-center gap-3 shadow-xl active:scale-95 transition"
            >
              <Square className="w-8 h-8 fill-current" />
              {t.stopBtn}
            </button>
          </div>
        ) : (
          <div className="bg-slate-900 border border-emerald-700/60 rounded-3xl p-6 text-center space-y-5">
            <CheckCircle2 className="w-16 h-16 text-emerald-400 mx-auto" />
            <h2 className="text-xl font-bold text-white">{t.doneTitle}</h2>
            <p className="text-sm text-slate-300 leading-relaxed">{t.doneSub}</p>

            {lastUrl && (
              <a
                href={lastUrl}
                download={lastFilename}
                className="w-full py-4 px-4 rounded-2xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-base flex items-center justify-center gap-2"
              >
                <Download className="w-5 h-5" />
                {t.downloadBtn}
              </a>
            )}

            <button
              onClick={() => setStep('ready')}
              className="w-full py-3.5 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold"
            >
              {t.newBtn}
            </button>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="text-center text-xs text-slate-500 pt-3 border-t border-slate-900">
        {t.savedCount} <span className="text-slate-300 font-bold">{count}</span>
      </footer>
    </div>
  );
}
