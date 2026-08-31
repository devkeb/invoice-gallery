# Invoice Gallery

An iPhone-only Expo app that captures or imports invoice photos, extracts the seller, total, currency, and date, and stores reviewed records locally on the phone.

## Prerequisites

- Node.js 22.13 or newer
- An iPhone with Expo Go for local testing
- An OpenAI API key for automatic extraction (API usage is billed separately)

## Install and run

```powershell
npm install
Copy-Item .env.example .env
```

Edit `.env`: set `OPENAI_API_KEY`, and replace the sample IP in `EXPO_PUBLIC_INVOICE_API_URL` with this computer's LAN IPv4 address. The iPhone and computer must be on the same Wi-Fi network.

Start the extraction service:

```powershell
npm run server
```

In another terminal, start Expo:

```powershell
npm start
```

Scan the QR code using the iPhone Camera app and open it in Expo Go.

## Perspective-corrected document scanning

The **Scan and flatten receipt** button uses Apple VisionKit to detect the paper,
correct its perspective, and improve readability. Because VisionKit is a native
module, this feature is not available in Expo Go. Create a development build:

```powershell
eas build --platform ios --profile development
```

Install that build on the registered iPhone, then run Metro for it:

```powershell
npx expo start --dev-client
```

The **Choose from Photos** flow can still be used without the native scanner.

## Production iPhone build

Install EAS CLI, sign in, and create an iOS build:

```powershell
npm install --global eas-cli
eas login
eas build:configure
eas build --platform ios
```

An Apple Developer account is required for device distribution or App Store submission. Deploy `server/index.mjs` to an HTTPS host and set `EXPO_PUBLIC_INVOICE_API_URL` to its public `/extract` URL before building.

Never put `OPENAI_API_KEY` in an `EXPO_PUBLIC_` variable; public Expo variables are bundled into the app.
