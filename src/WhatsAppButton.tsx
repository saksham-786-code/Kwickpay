import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

// Floating chat button. The number comes from the admin panel; no number means nothing is shown.
export default function WhatsAppButton() {
  const [num, setNum] = useState('');
  const { pathname } = useLocation();
  useEffect(() => { fetch('/api/config').then((r) => r.json()).then((j) => setNum(/^\d{8,15}$/.test(j.data?.whatsapp || '') ? j.data.whatsapp : '')).catch(() => {}); }, []);
  if (!num || ['/saksham', '/checkout/', '/pay/'].some((x) => pathname.startsWith(x))) return null;   // not on admin, hosted checkout or payment forms
  return (<a className="wa" href={`https://wa.me/${num}`} target="_blank" rel="noopener noreferrer" aria-label="Chat with us on WhatsApp">
    <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><path fill="#fff" d="M16 4C9.4 4 4 9.3 4 15.8c0 2.3.7 4.5 1.9 6.3L4 28l6.1-1.8c1.7.9 3.6 1.4 5.6 1.4 6.6 0 12-5.3 12-11.8S22.6 4 16 4zm0 21.3c-1.8 0-3.6-.5-5.1-1.4l-.4-.2-3.6 1.1 1.2-3.5-.3-.4a9.4 9.4 0 0 1-1.5-5.1C6.3 10.7 10.7 6.4 16 6.4s9.7 4.3 9.7 9.4-4.4 9.5-9.7 9.5z" /><path fill="#fff" d="M21.2 18.6c-.3-.1-1.7-.8-2-.9-.3-.1-.5-.1-.7.1-.2.3-.8.9-.9 1.1-.2.2-.3.2-.6.1-1.7-.8-2.8-1.5-3.9-3.4-.3-.5.3-.5.8-1.5.1-.2 0-.4 0-.5l-.9-2.1c-.2-.5-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.4s1 2.8 1.2 3c.1.2 2 3.1 4.9 4.3 1.8.8 2.5.8 3.4.7.5-.1 1.7-.7 1.9-1.4.2-.7.2-1.2.2-1.4-.1-.1-.3-.2-.6-.3z" /></svg>
  </a>);
}
