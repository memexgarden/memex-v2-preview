import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "../../core/ui/coss/card.js";
import { QrCode } from "../../core/ui/registry/qr-code/qr-code.js";

export function QrCodeExamples() {
  return (
    <section aria-label="QrCode">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>QrCode</h2>
          </CardTitle>
          <CardDescription>
            An SVG QR code of a text, such as the otpauth address of an
            authenticator app. It is black on white in both themes, because many
            phone cameras read only dark modules on a light ground.
          </CardDescription>
        </CardHeader>
        <CardPanel>
          <QrCode
            value="otpauth://totp/Example:person%40example.test?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Example"
            label="QR code of an example authenticator app"
          />
        </CardPanel>
      </Card>
    </section>
  );
}
