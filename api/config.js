// Sends the public Firebase web settings to the browser.
// These values are not secret (Firebase says they are safe to expose); the security rules protect the data.
export default function handler(req, res) {
  const cfg = {
    apiKey: process.env.FIREBASE_API_KEY,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN,
    projectId: process.env.FIREBASE_PROJECT_ID,
    appId: process.env.FIREBASE_APP_ID,
    contact: process.env.CONTACT_EMAIL || ''
  };
  res.setHeader('Cache-Control', 'public, max-age=300');
  if (!cfg.apiKey || !cfg.projectId) return res.status(200).json({ firebase: null, contact: cfg.contact });
  const { contact, ...firebase } = cfg;
  res.status(200).json({ firebase, contact });
}
