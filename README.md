# Invoice Gallery

An iPhone-only Expo app that captures or imports invoice photos, extracts the seller, date, currency, itemized purchases, subtotal, and total, and stores reviewed records locally on the phone.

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

## Selecting multiple receipts

**Choose Photos** accepts up to 50 images at once. Each image is treated as a
separate receipt. For a multi-photo selection, the app first extracts every
photo in order and displays progress such as **2/4**. Review begins after the
whole batch has finished processing, and then each prepared receipt is reviewed
and saved in the selected order. You can skip an unreadable photo without
cancelling the rest of the batch.
During review, **Subtotal** and **Invoice Total** belong to the current receipt;
the displayed **Total** adds the current receipt to previously saved receipts in
the same currency.

## Receipt albums

The home screen contains Home and Business folders. Existing receipts are
migrated into Home. Add top-level albums with **+ Add album**. Open
**Manage** on any album to add a sub-album, rename it, or add an optional album
description of up to 140 characters. Descriptions appear on folder cards and in
the folder picker and are stored locally with the album. Every sub-album can
contain more sub-albums, with no fixed nesting limit. Opening an album shows its
immediate sub-albums and the receipts stored directly inside it. Use the folder
picker during receipt review to choose any nested destination by its full path.

The first folder remains the protected fallback even if renamed. Removing any
other folder never deletes its contents: direct receipts move to its parent (or
the fallback for a top-level folder), and child folders move up one level.

To distribute a saved receipt into a sub-album, tap **Move** on its gallery row,
browse to the destination, and choose **Move to…**. Tapping the rest of the row
still opens invoice details.

## Invoice details

The receipt photo initially shows as a compact strip containing its top header.
Tap it to switch between the strip and the full uncropped image. The totals card calculates the item sum
from line subtotals (or quantity times unit price when needed) and checks it
against the saved receipt subtotal. Differences remain warnings because taxes,
fees, and discounts can legitimately change the final receipt total.

## Perspective-corrected document scanning

The scanner UI is temporarily hidden for testing. Its implementation remains in
`App.tsx`; set `SHOW_DOCUMENT_SCANNER` to `true` to display the button again.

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
