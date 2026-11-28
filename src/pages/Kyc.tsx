import { useEffect, useRef, useState } from 'react';
import { supabase, wal } from '../lib';

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };
const duration = (f: Blob) => new Promise<number>((ok) => {
  const v = document.createElement('video'); v.preload = 'metadata';
  v.onloadedmetadata = () => { URL.revokeObjectURL(v.src); ok(v.duration); }; v.onerror = () => ok(NaN); v.src = URL.createObjectURL(f);
});

export default function Kyc({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [ch, setCh] = useState<{ challenge_id: string; otp: string } | null>(null);
  const [f, setF] = useState({ legal_name: '', business_name: '', aadhaar: '' });
  const [front, setFront] = useState<File | null>(null); const [back, setBack] = useState<File | null>(null);
  const [video, setVideo] = useState<File | null>(null); const [vurl, setVurl] = useState('');
  const [mode, setMode] = useState<'record' | 'upload'>('record');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [cam, setCam] = useState(false); const [phase, setPhase] = useState(''); const [sec, setSec] = useState(0);
  const stream = useRef<MediaStream | null>(null); const rec = useRef<MediaRecorder | null>(null); const chunks = useRef<Blob[]>([]);
  const vref = useRef<HTMLVideoElement>(null); const timers = useRef<number[]>([]);

  useEffect(() => { wal({ action: 'kyc_start' }).then(setCh).catch((e) => setErr(e.message)); return stop; }, []);
  const stop = () => { timers.current.forEach(clearInterval); stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; };
  useEffect(() => { if (cam && vref.current && stream.current) { vref.current.srcObject = stream.current; vref.current.play(); } }, [cam]);

  async function openCam() {
    try { stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: true }); setCam(true); setErr(''); }
    catch { setErr('Could not open the camera. Allow camera access, or upload a video file instead.'); }
  }
  function startRec() {
    let n = 3; setPhase(`Starting in ${n}…`);
    const c = window.setInterval(() => { n--; if (n > 0) return setPhase(`Starting in ${n}…`); clearInterval(c); begin(); }, 1000); timers.current.push(c);
  }
  function begin() {
    chunks.current = [];
    const mt = ['video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
    const r = new MediaRecorder(stream.current!, mt ? { mimeType: mt } : undefined); rec.current = r;
    r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
    r.onstop = () => {
      const type = (r.mimeType || 'video/webm').split(';')[0];
      const file = new File(chunks.current, `video.${EXT[type] || 'webm'}`, { type });
      setVideo(file); setVurl(URL.createObjectURL(file)); stop(); setCam(false); setPhase('');
    };
    r.start(); let s = 0; setSec(0); setPhase('Recording');
    const t = window.setInterval(() => { s++; setSec(s); if (s >= 10) r.state === 'recording' && r.stop(); }, 1000); timers.current.push(t);
  }
  async function pickVideo(file?: File) {
    if (!file) return;
    if (!/\.(mp4|webm|mov)$/i.test(file.name) || file.size > 52428800) return setErr('Upload an MP4, WebM or MOV file under 50 MB.');
    const d = await duration(file);
    if (isFinite(d) && (d < 4.5 || d > 10.5)) return setErr('The video must be 5 to 10 seconds long.');
    setErr(''); setVideo(file); setVurl(URL.createObjectURL(file));
  }
  const pickImg = (set: (f: File) => void) => (e: any) => {
    const file: File = e.target.files[0]; if (!file) return;
    if (!EXT[file.type] || file.type.startsWith('video') || file.size > 8 * 1024 * 1024) return setErr('Use a JPG, PNG or WebP photo under 8 MB.');
    setErr(''); set(file);
  };

  async function submit() {
    if (!ch) return;
    const aad = f.aadhaar.replace(/\s/g, '');
    if (f.legal_name.trim().length < 2 || f.business_name.trim().length < 2) return setErr('Enter your legal name and business name.');
    if (!/^[2-9]\d{11}$/.test(aad)) return setErr('Enter a valid 12-digit Aadhaar number.');
    if (!front || !back || !video) return setErr('Add both Aadhaar photos and the verification video.');
    setBusy(true); setErr('');
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const dir = `${user!.id}/${ch.challenge_id}`;
      const up = async (name: string, file: File) => {
        const path = `${dir}/${name}.${EXT[file.type] || file.name.split('.').pop()!.toLowerCase()}`;
        const { error } = await supabase.storage.from('kyc').upload(path, file, { contentType: file.type, upsert: false });
        if (error) throw new Error('Upload failed: ' + error.message); return path;
      };
      const [fp, bp, vp] = [await up('front', front), await up('back', back), await up('video', video)];
      await wal({ action: 'kyc_submit', challenge_id: ch.challenge_id, ...f, aadhaar: aad, front_path: fp, back_path: bp, video_path: vp });
      onDone();
    } catch (e: any) { setErr(e.message); setBusy(false); }
  }

  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (<div className="glass">
    <h3>KYC verification</h3>
    <label>Full legal name (as on Aadhaar)</label><input value={f.legal_name} onChange={set('legal_name')} />
    <label>Registered business or shop name</label><input value={f.business_name} onChange={set('business_name')} />
    <label>Aadhaar number (12 digits)</label><input inputMode="numeric" maxLength={14} value={f.aadhaar} onChange={set('aadhaar')} />
    <label>Aadhaar card front photo</label><input type="file" accept="image/jpeg,image/png,image/webp" onChange={pickImg(setFront)} />
    <label>Aadhaar card back photo</label><input type="file" accept="image/jpeg,image/png,image/webp" onChange={pickImg(setBack)} />
    <h3 style={{ margin: '18px 0 6px' }}>Live video verification</h3>
    <p className="mute" style={{ margin: 0 }}>Record 5 to 10 seconds of yourself saying or showing this code:</p>
    <div className="otpbig">{ch?.otp ?? '······'}</div>
    <div className="toggle" style={{ margin: '8px 0' }}>
      <button className={mode === 'record' ? 'on' : ''} onClick={() => setMode('record')}>Record with webcam</button>
      <button className={mode === 'upload' ? 'on' : ''} onClick={() => { stop(); setCam(false); setMode('upload'); }}>Upload a video file</button></div>
    {mode === 'record' ? (cam
      ? <><div className="vwrap"><video ref={vref} className="vid" muted playsInline /><div className="ov">{ch?.otp}</div></div>
          <div className="row"><button disabled={!!phase} onClick={startRec}>Start recording</button>
            <button className="ghost" disabled={phase !== 'Recording' || sec < 5} onClick={() => rec.current?.stop()}>Stop</button>
            <span className="mute">{phase === 'Recording' ? `Recording ${sec} / 10 s` : phase}</span></div></>
      : <div className="row"><button className="ghost" onClick={openCam}>Open camera</button></div>)
      : <><label>Video file (MP4, WebM or MOV, 5 to 10 seconds)</label><input type="file" accept=".mp4,.webm,.mov,video/mp4,video/webm,video/quicktime" onChange={(e) => pickVideo(e.target.files?.[0])} /></>}
    {vurl && <video className="vid" controls playsInline src={vurl} />}
    <p className="err">{err}</p>
    <div className="row"><button disabled={busy || !ch} onClick={submit}>{busy ? 'Uploading…' : 'Submit for review'}</button><button className="ghost" onClick={() => { stop(); onCancel(); }}>Cancel</button></div>
    <p className="mute" style={{ fontSize: 13 }}>Your documents are stored in a private bucket that only you and platform admins can open.</p>
  </div>);
}
