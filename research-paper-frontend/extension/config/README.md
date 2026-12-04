# extension/config

`dev-extension-key.pub.b64` - the **public** key (base64 DER, SubjectPublicKeyInfo)
written into `manifest.json` as `"key"`. Chrome derives the extension ID from it,
so every unpacked build has the same ID: `meifdjhfogjajeieamkoadpeigcaglpp`.
That keeps the Kite redirect URL (`https://<id>.chromiumapp.org/`) stable.
The private key is not needed to load an unpacked extension and is never committed.
See docs/PERMISSIONS_JUSTIFICATION.md, section "Extension ID".
