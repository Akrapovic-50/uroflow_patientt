import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Video,
  Mic,
  ShieldCheck,
  CloudUpload,
  CheckCircle2,
  AlertTriangle,
  Play,
  Square,
  RotateCcw,
  Trash2,
  SwitchCamera,
  HardDrive,
  Lock,
  RefreshCw,
  Download,
} from 'lucide-react';

declare global {
  interface Window {
    JSZip?: {
      new (): {
        file: (name: string, data: Blob | string) => void;
        generateAsync: (options: { type: 'blob' }) => Promise<Blob>;
      };
    };
  }
}

// ============================================================================
// 1. CONFIGURATION CLOUD (SUPABASE ANONYME — SANS E-MAIL PATIENT)
// ============================================================================
const SUPABASE_URL = 'https://eqniubksgobzhdccllgz.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_wAeaphMDYkMiLcnKPYrzkA_CNwFuS_-';
const SUPABASE_BUCKET = 'uroflow-patient-captures';

const DB_NAME = 'UroFlowPatientDB';
const DB_VERSION = 1;
const STORE_RECORDS = 'patient_records';
const STORE_MEDIA = 'patient_media';

interface PatientCaptureRecord {
  id: string;
  createdAtIso: string;
  createdAtEpoch: number;
  participantCode: string;
  language: 'fr' | 'darija';
  cameraFacingMode: 'environment' | 'user';
  durationSec: number;
  videoMimeType: string;
  videoSizeBytes: number;
  audioSizeBytes: number;
  symptomNotes: string;
  cloudStatus: 'pending' | 'uploaded' | 'error';
  cloudError?: string;
  uploadedAtIso?: string;
}

interface PatientMediaBlobs {
  id: string;
  videoBlob: Blob;
  audioBlob: Blob;
}

// ============================================================================
// 2. STOCKAGE LOCAL INDEXEDDB (100% HORS-LIGNE EN PRIORITÉ)
// ============================================================================

function openPatientDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_RECORDS)) {
        db.createObjectStore(STORE_RECORDS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        db.createObjectStore(STORE_MEDIA, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveCaptureLocally(
  record: PatientCaptureRecord,
  blobs: PatientMediaBlobs
): Promise<void> {
  const db = await openPatientDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_RECORDS, STORE_MEDIA], 'readwrite');
    tx.objectStore(STORE_RECORDS).put(record);
    tx.objectStore(STORE_MEDIA).put(blobs);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function updateCaptureRecordLocally(record: PatientCaptureRecord): Promise<void> {
  const db = await openPatientDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RECORDS, 'readwrite');
    tx.objectStore(STORE_RECORDS).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function listCapturesLocally(): Promise<PatientCaptureRecord[]> {
  const db = await openPatientDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RECORDS, 'readonly');
    const req = tx.objectStore(STORE_RECORDS).getAll();
    req.onsuccess = () => {
      db.close();
      const items = (req.result as PatientCaptureRecord[]) || [];
      items.sort((a, b) => b.createdAtEpoch - a.createdAtEpoch);
      resolve(items);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

async function getMediaLocally(id: string): Promise<PatientMediaBlobs | undefined> {
  const db = await openPatientDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MEDIA, 'readonly');
    const req = tx.objectStore(STORE_MEDIA).get(id);
    req.onsuccess = () => {
      db.close();
      resolve(req.result as PatientMediaBlobs | undefined);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

async function deleteCaptureLocally(id: string): Promise<void> {
  const db = await openPatientDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_RECORDS, STORE_MEDIA], 'readwrite');
    tx.objectStore(STORE_RECORDS).delete(id);
    tx.objectStore(STORE_MEDIA).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

// ============================================================================
// 3. ENVOI SUPABASE ANONYME (SANS E-MAIL — COMPATIBLE TOUS TÉLÉPHONES)
// ============================================================================

async function getAnonymousAccessToken(): Promise<string> {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    },
    body: JSON.stringify({}),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Auth anonyme Supabase (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const token = data?.access_token || data?.session?.access_token;
  if (!token) {
    throw new Error('Jeton anonyme manquant. Vérifiez "Anonymous Sign-ins" dans Supabase Auth.');
  }
  return token;
}

async function uploadBlobToSupabaseStorage(
  token: string,
  objectPath: string,
  blob: Blob
): Promise<void> {
  const encodedPath = objectPath
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');

  const res = await fetch(
    `${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(SUPABASE_BUCKET)}/${encodedPath}`,
    {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
        'Content-Type': blob.type || 'application/octet-stream',
        'x-upsert': 'true',
      },
      body: blob,
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Upload Storage (${res.status}): ${errText}`);
  }
}

function buildMetadataPayload(record: PatientCaptureRecord) {
  return {
    id: record.id,
    createdAtIso: record.createdAtIso,
    participantCode: record.participantCode,
    language: record.language,
    cameraFacingMode: record.cameraFacingMode,
    durationSec: record.durationSec,
    videoMimeType: record.videoMimeType,
    videoSizeBytes: record.videoSizeBytes,
    audioSizeBytes: record.audioSizeBytes,
    symptomNotes: record.symptomNotes,
  };
}

async function uploadCaptureToCloud(
  record: PatientCaptureRecord,
  blobs: PatientMediaBlobs
): Promise<void> {
  if (!navigator.onLine) {
    throw new Error('Pas de connexion Internet : conservé en local pour envoi ultérieur.');
  }

  const token = await getAnonymousAccessToken();
  const cleanCode = (record.participantCode || 'ANON').replace(/[^a-zA-Z0-9_-]/g, '_');
  const folder = `${cleanCode}/${record.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  const videoExt = blobs.videoBlob.type.includes('mp4') ? 'mp4' : 'webm';

  await uploadBlobToSupabaseStorage(token, `${folder}/video.${videoExt}`, blobs.videoBlob);

  const metaBlob = new Blob([JSON.stringify(buildMetadataPayload(record), null, 2)], {
    type: 'application/json',
  });
  await uploadBlobToSupabaseStorage(token, `${folder}/metadata.json`, metaBlob);
}

// ============================================================================
// 4. EXPORT ZIP LOCAL (JSZip chargé via index.html)
// ============================================================================

async function downloadCaptureZip(
  record: PatientCaptureRecord,
  blobs: PatientMediaBlobs
): Promise<void> {
  const JSZipCtor = window.JSZip;
  if (!JSZipCtor) {
    throw new Error('JSZip non chargé. Vérifiez la balise <script> dans index.html.');
  }

  const zip = new JSZipCtor();
  const videoExt = blobs.videoBlob.type.includes('mp4') ? 'mp4' : 'webm';
  const safeId = record.id.replace(/[^a-zA-Z0-9_-]/g, '_');

  zip.file(`${safeId}_video.${videoExt}`, blobs.videoBlob);
  zip.file(
    `${safeId}_metadata.json`,
    JSON.stringify(buildMetadataPayload(record), null, 2)
  );

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(zipBlob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeId}.zip`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// 5. UTILITAIRES MÉDIA & FORMATAGE
// ============================================================================

function getSupportedVideoMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 o';
  const k = 1024;
  const units = ['o', 'Ko', 'Mo', 'Go'];
  const idx = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, idx)).toFixed(1)} ${units[idx]}`;
}

// ============================================================================
// 6. COMPOSANT PRINCIPAL UROFLOW PATIENT (AVEC VIDÉO + CLOUD ANONYME + ZIP)
// ============================================================================

export default function App() {
  const [language, setLanguage] = useState<'fr' | 'darija'>('fr');
  const [participantCode, setParticipantCode] = useState<string>(
    () => localStorage.getItem('uf_patient_code') || 'PAT-001'
  );
  const [symptomNotes, setSymptomNotes] = useState<string>('');
  const [cameraFacingMode, setCameraFacingMode] = useState<'environment' | 'user'>('environment');

  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startPerfRef = useRef<number>(0);

  const [cameraReady, setCameraReady] = useState<boolean>(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [elapsedSec, setElapsedSec] = useState<number>(0);

  const [pendingPreview, setPendingPreview] = useState<{
    videoBlob: Blob;
    audioBlob: Blob;
    videoUrl: string;
    durationSec: number;
  } | null>(null);

  const [records, setRecords] = useState<PatientCaptureRecord[]>([]);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [zippingId, setZippingId] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  useEffect(() => {
    localStorage.setItem('uf_patient_code', participantCode.trim() || 'PAT-001');
  }, [participantCode]);

  const refreshRecords = useCallback(async () => {
    const list = await listCapturesLocally();
    setRecords(list);
  }, []);

  useEffect(() => {
    refreshRecords();
  }, [refreshRecords]);

  useEffect(() => {
    let mounted = true;
    setMediaError(null);
    setCameraReady(false);

    async function openCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMediaError('Caméra/Micro non disponibles sur ce navigateur.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: cameraFacingMode,
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: 1,
          },
        });
        if (!mounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoPreviewRef.current) {
          videoPreviewRef.current.srcObject = stream;
        }
        setCameraReady(true);
      } catch (err: any) {
        if (!mounted) return;
        setMediaError(
          err?.name === 'NotAllowedError'
            ? 'Autorisez la caméra et le microphone dans les réglages du téléphone.'
            : `Erreur caméra/micro : ${err?.message || 'inconnue'}`
        );
      }
    }

    openCamera();

    return () => {
      mounted = false;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [cameraFacingMode, pendingPreview]);

  useEffect(() => {
    if (!isRecording) return;
    const timer = window.setInterval(() => {
      setElapsedSec((performance.now() - startPerfRef.current) / 1000);
    }, 150);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  const startRecording = () => {
    if (!streamRef.current || isRecording) return;
    chunksRef.current = [];
    setElapsedSec(0);
    setStatusBanner(null);

    const mimeType = getSupportedVideoMime();
    const recorder = mimeType
      ? new MediaRecorder(streamRef.current, { mimeType })
      : new MediaRecorder(streamRef.current);

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        chunksRef.current.push(e.data);
      }
    };

    recorder.onstop = () => {
      const durationSec = Number(
        ((performance.now() - startPerfRef.current) / 1000).toFixed(2)
      );
      const videoBlob = new Blob(chunksRef.current, {
        type: recorder.mimeType || 'video/webm',
      });
      const audioBlob = new Blob([], { type: 'audio/webm' });
      const videoUrl = URL.createObjectURL(videoBlob);
      setPendingPreview({
        videoBlob,
        audioBlob,
        videoUrl,
        durationSec,
      });
    };

    startPerfRef.current = performance.now();
    setIsRecording(true);
    recorder.start(500);
    mediaRecorderRef.current = recorder;
  };

  const stopRecording = () => {
    if (!isRecording) return;
    setIsRecording(false);
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
  };

  const discardPending = () => {
    if (pendingPreview) {
      URL.revokeObjectURL(pendingPreview.videoUrl);
      setPendingPreview(null);
    }
  };

  const buildDraftRecord = (now: Date): PatientCaptureRecord => {
    const cleanCode = (participantCode.trim() || 'PAT-001').toUpperCase();
    const id = `${cleanCode}_${now.toISOString().replace(/[:.]/g, '-')}`;
    return {
      id,
      createdAtIso: now.toISOString(),
      createdAtEpoch: now.getTime(),
      participantCode: cleanCode,
      language,
      cameraFacingMode,
      durationSec: pendingPreview?.durationSec || 0,
      videoMimeType: pendingPreview?.videoBlob.type || 'video/webm',
      videoSizeBytes: pendingPreview?.videoBlob.size || 0,
      audioSizeBytes: pendingPreview?.audioBlob.size || 0,
      symptomNotes: symptomNotes.trim(),
      cloudStatus: 'pending',
    };
  };

  const handleSyncRecord = async (rec: PatientCaptureRecord) => {
    setUploadingId(rec.id);
    try {
      const media = await getMediaLocally(rec.id);
      if (!media) {
        throw new Error('Fichier média introuvable en local.');
      }
      await uploadCaptureToCloud(rec, media);
      const updated: PatientCaptureRecord = {
        ...rec,
        cloudStatus: 'uploaded',
        cloudError: undefined,
        uploadedAtIso: new Date().toISOString(),
      };
      await updateCaptureRecordLocally(updated);
      await refreshRecords();
      setStatusBanner(
        language === 'fr'
          ? `Envoi cloud réussi pour ${rec.participantCode}.`
          : `Tssift l-cloud b-naja7 l-${rec.participantCode}.`
      );
    } catch (err: any) {
      const updated: PatientCaptureRecord = {
        ...rec,
        cloudStatus: 'error',
        cloudError: err?.message || 'Échec envoi cloud',
      };
      await updateCaptureRecordLocally(updated);
      await refreshRecords();
      setStatusBanner(updated.cloudError || 'Erreur cloud');
    } finally {
      setUploadingId(null);
    }
  };

  const saveAndOptionallyUpload = async (autoUpload: boolean) => {
    if (!pendingPreview) return;
    const record = buildDraftRecord(new Date());
    const blobs: PatientMediaBlobs = {
      id: record.id,
      videoBlob: pendingPreview.videoBlob,
      audioBlob: pendingPreview.audioBlob,
    };

    await saveCaptureLocally(record, blobs);
    discardPending();
    setSymptomNotes('');
    await refreshRecords();

    if (autoUpload) {
      await handleSyncRecord(record);
    } else {
      setStatusBanner(
        language === 'fr'
          ? 'Enregistré en local. Vous pouvez envoyer vers le cloud quand vous voulez.'
          : 'Tssjel f-telephone. Tqder tsifto l-cloud imta bghiti.'
      );
    }
  };

  const handleDownloadPendingZip = async () => {
    if (!pendingPreview) return;
    setZippingId('pending');
    try {
      const record = buildDraftRecord(new Date());
      const blobs: PatientMediaBlobs = {
        id: record.id,
        videoBlob: pendingPreview.videoBlob,
        audioBlob: pendingPreview.audioBlob,
      };
      await saveCaptureLocally(record, blobs);
      await downloadCaptureZip(record, blobs);
      discardPending();
      setSymptomNotes('');
      await refreshRecords();
      setStatusBanner(
        language === 'fr'
          ? `Archive ZIP téléchargée (${record.id}.zip).`
          : `ZIP ttelechargea (${record.id}.zip).`
      );
    } catch (err: any) {
      setStatusBanner(err?.message || 'Erreur lors de la création du ZIP.');
    } finally {
      setZippingId(null);
    }
  };

  const handleDownloadRecordZip = async (rec: PatientCaptureRecord) => {
    setZippingId(rec.id);
    try {
      const media = await getMediaLocally(rec.id);
      if (!media) {
        throw new Error('Fichier média introuvable en local.');
      }
      await downloadCaptureZip(rec, media);
      setStatusBanner(
        language === 'fr'
          ? `Archive ZIP téléchargée pour ${rec.participantCode}.`
          : `ZIP ttelechargea l-${rec.participantCode}.`
      );
    } catch (err: any) {
      setStatusBanner(err?.message || 'Erreur lors du téléchargement ZIP.');
    } finally {
      setZippingId(null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 px-4 py-5">
      <div className="max-w-xl mx-auto space-y-5">
        <header className="flex items-center justify-between gap-3 bg-slate-900 border border-slate-800 p-4 rounded-2xl">
          <div>
            <h1 className="text-xl font-extrabold text-emerald-400">
              UroFlow Patient
            </h1>
            <p className="text-xs text-slate-400 flex items-center gap-1.5 mt-0.5">
              <Lock className="w-3.5 h-3.5 text-emerald-400" />
              {language === 'fr'
                ? 'Sans e-mail • Code anonyme + ZIP local & Cloud'
                : 'Bla email • Code anonyme + ZIP local o Cloud'}
            </p>
          </div>

          <div className="flex rounded-xl bg-slate-800 p-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => setLanguage('fr')}
              className={`px-3 py-1.5 rounded-lg ${
                language === 'fr' ? 'bg-emerald-600 text-white' : 'text-slate-300'
              }`}
            >
              FR
            </button>
            <button
              type="button"
              onClick={() => setLanguage('darija')}
              className={`px-3 py-1.5 rounded-lg ${
                language === 'darija' ? 'bg-emerald-600 text-white' : 'text-slate-300'
              }`}
            >
              Darija
            </button>
          </div>
        </header>

        <div className="p-4 rounded-2xl bg-emerald-950/50 border border-emerald-800 text-xs sm:text-sm text-emerald-100 space-y-1">
          <p className="font-bold flex items-center gap-2 text-emerald-300">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            {language === 'fr'
              ? 'Règle de cadrage : filmer uniquement le jet et la cuvette'
              : 'Qaidat tswir : swwer ghir l-jet o l-cuvette bou7dhom'}
          </p>
          <p className="text-emerald-200/90">
            {language === 'fr'
              ? 'Aucun e-mail ni nom demandé. Le visage et les parties intimes ne doivent jamais apparaître.'
              : 'Ma kayn la email la smiya. L-wjah o l-mantiqa l-7assassa khasshom ykono kharij tswir.'}
          </p>
        </div>

        {statusBanner && (
          <div className="p-3.5 rounded-xl bg-slate-800 border border-emerald-500/50 text-xs sm:text-sm font-semibold text-emerald-200">
            {statusBanner}
          </div>
        )}

        <div className="bg-slate-900 border border-slate-800 p-4 rounded-2xl space-y-2">
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-400">
            {language === 'fr' ? 'Code anonyme du patient' : 'Code anonyme dyal l-patient'}
          </label>
          <input
            type="text"
            value={participantCode}
            onChange={(e) => setParticipantCode(e.target.value.toUpperCase())}
            placeholder="Ex. PAT-001"
            className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 font-mono font-bold text-base focus:border-emerald-500 focus:outline-none"
          />
        </div>

        {!pendingPreview ? (
          <div className="bg-slate-900 border border-slate-800 p-4 rounded-2xl space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold flex items-center gap-2">
                <Video className="w-4 h-4 text-emerald-400" />
                {language === 'fr' ? 'Capture vidéo + audio' : 'Tswir video + ssawt'}
              </span>
              <span
                className={`px-3 py-1 rounded-lg font-mono text-sm font-extrabold ${
                  isRecording ? 'bg-red-600 text-white' : 'bg-slate-800 text-slate-300'
                }`}
              >
                {formatSec(elapsedSec)}
              </span>
            </div>

            <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3] border border-slate-700">
              <video
                ref={videoPreviewRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />

              <div className="absolute inset-0 pointer-events-none p-4 flex flex-col justify-between">
                <div className="self-center bg-black/75 text-amber-300 text-xs font-bold px-3 py-1 rounded-lg border border-amber-400/50">
                  {language === 'fr'
                    ? 'Cuvette & jet uniquement'
                    : 'Cuvette o l-jet ghir'}
                </div>
                <div className="self-center bg-red-600/90 text-white text-[11px] font-bold px-2.5 py-0.5 rounded">
                  {language === 'fr'
                    ? 'Visage & anatomie hors cadre'
                    : 'Bla wjah o bla tshri7'}
                </div>
              </div>

              {!isRecording && (
                <button
                  type="button"
                  onClick={() =>
                    setCameraFacingMode((prev) =>
                      prev === 'environment' ? 'user' : 'environment'
                    )
                  }
                  className="absolute bottom-3 right-3 px-3 py-2 rounded-xl bg-slate-900/85 text-white text-xs font-bold flex items-center gap-1.5 border border-white/15"
                >
                  <SwitchCamera className="w-4 h-4" />
                  {cameraFacingMode === 'environment' ? 'Arrière' : 'Avant'}
                </button>
              )}
            </div>

            {mediaError && (
              <div className="p-3 rounded-xl bg-red-950 border border-red-700 text-red-200 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{mediaError}</span>
              </div>
            )}

            {!isRecording ? (
              <button
                type="button"
                disabled={!cameraReady || Boolean(mediaError)}
                onClick={startRecording}
                className="w-full py-4 px-5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-700 text-white font-extrabold text-lg flex items-center justify-center gap-2.5 transition"
              >
                <Play className="w-6 h-6 fill-current" />
                <span>
                  {language === 'fr' ? 'Démarrer la vidéo' : 'Bda tswir video'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={stopRecording}
                className="w-full py-4 px-5 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-extrabold text-lg flex items-center justify-center gap-2.5 transition"
              >
                <Square className="w-6 h-6 fill-current" />
                <span>
                  {language === 'fr' ? 'Arrêter l’enregistrement' : 'Wqqef tswir'}
                </span>
              </button>
            )}
          </div>
        ) : (
          <div className="bg-slate-900 border border-slate-800 p-4 rounded-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-extrabold text-base">
                {language === 'fr' ? 'Vérifier avant envoi' : 'Chouf qbel ma tsift'}
              </h2>
              <span className="text-xs font-mono text-slate-400">
                {pendingPreview.durationSec.toFixed(1)} s •{' '}
                {formatBytes(pendingPreview.videoBlob.size)}
              </span>
            </div>

            <video
              src={pendingPreview.videoUrl}
              controls
              playsInline
              className="w-full rounded-xl bg-black aspect-[4/3] object-contain"
            />

            <div>
              <label className="block text-xs font-bold text-slate-400 mb-1">
                {language === 'fr'
                  ? 'Observation rapide (optionnel)'
                  : 'Moula7ada khfifa (ila bghiti)'}
              </label>
              <input
                type="text"
                value={symptomNotes}
                onChange={(e) => setSymptomNotes(e.target.value)}
                placeholder={
                  language === 'fr'
                    ? 'Ex. Brûlure légère, jet faible...'
                    : 'Matalan: 7riq khfif, jet d3if...'
                }
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => saveAndOptionallyUpload(true)}
                className="py-3.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm flex items-center justify-center gap-2"
              >
                <CloudUpload className="w-5 h-5" />
                <span>
                  {language === 'fr'
                    ? 'Enregistrer & Envoyer au Médecin'
                    : 'Sjel o Sift l-Tbib'}
                </span>
              </button>

              <button
                type="button"
                disabled={zippingId === 'pending'}
                onClick={handleDownloadPendingZip}
                className="py-3.5 px-4 rounded-xl bg-sky-700 hover:bg-sky-600 disabled:bg-slate-700 text-white font-extrabold text-sm flex items-center justify-center gap-2"
              >
                <Download className="w-5 h-5" />
                <span>
                  {language === 'fr' ? 'Télécharger le ZIP (local)' : 'Telecharger ZIP'}
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => saveAndOptionallyUpload(false)}
              className="w-full py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-sm flex items-center justify-center gap-2"
            >
              <HardDrive className="w-5 h-5 text-emerald-400" />
              <span>
                {language === 'fr' ? 'Garder en local seulement' : 'Khlli f-telephone ghir'}
              </span>
            </button>

            <button
              type="button"
              onClick={discardPending}
              className="w-full py-2.5 rounded-xl bg-red-950/60 border border-red-800 text-red-200 font-bold text-xs flex items-center justify-center gap-1.5"
            >
              <RotateCcw className="w-4 h-4" />
              <span>{language === 'fr' ? 'Refaire la vidéo' : '3awd swwer'}</span>
            </button>
          </div>
        )}

        <section className="bg-slate-900 border border-slate-800 p-4 rounded-2xl space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Mic className="w-4 h-4 text-emerald-400" />
              {language === 'fr'
                ? `Enregistrements (${records.length})`
                : `Li tssjlo (${records.length})`}
            </h2>
          </div>

          {records.length === 0 ? (
            <p className="text-xs text-slate-500 py-3 text-center">
              {language === 'fr'
                ? 'Aucune capture enregistrée pour le moment.'
                : 'Mazal ma kayn 7ta tswir.'}
            </p>
          ) : (
            <div className="space-y-2.5">
              {records.map((rec) => (
                <div
                  key={rec.id}
                  className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-sm text-emerald-400">
                        {rec.participantCode}
                      </span>
                      {rec.cloudStatus === 'uploaded' ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300 bg-emerald-950 px-2 py-0.5 rounded-full">
                          <CheckCircle2 className="w-3 h-3" /> Cloud OK
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-amber-300 bg-amber-950 px-2 py-0.5 rounded-full">
                          {rec.cloudStatus === 'error' ? 'Erreur Cloud' : 'Local'}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 truncate mt-0.5">
                      {rec.durationSec.toFixed(1)} s • {formatBytes(rec.videoSizeBytes)} •{' '}
                      {new Date(rec.createdAtEpoch).toLocaleTimeString('fr-FR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                    {rec.cloudError && rec.cloudStatus === 'error' && (
                      <p className="text-[11px] text-red-400 truncate mt-0.5">
                        {rec.cloudError}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={zippingId === rec.id}
                      onClick={() => handleDownloadRecordZip(rec)}
                      className="px-2.5 py-2 rounded-lg bg-sky-700 hover:bg-sky-600 disabled:bg-slate-800 text-white text-xs font-bold flex items-center gap-1"
                      title="Télécharger l'archive ZIP"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>ZIP</span>
                    </button>
                    {rec.cloudStatus !== 'uploaded' && (
                      <button
                        type="button"
                        disabled={uploadingId === rec.id}
                        onClick={() => handleSyncRecord(rec)}
                        className="px-2.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1"
                        title="Envoyer vers le cloud"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${
                            uploadingId === rec.id ? 'animate-spin' : ''
                          }`}
                        />
                        <span>Cloud</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteCaptureLocally(rec.id);
                        await refreshRecords();
                      }}
                      className="p-2 rounded-lg bg-slate-900 hover:bg-red-950 text-red-400"
                      title="Supprimer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
