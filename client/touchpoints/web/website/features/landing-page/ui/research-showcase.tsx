import { Card, CardPanel, CardTitle } from "@/features/core/ui/coss/card";
import Icon from "@/features/core/ui/components/icon";

import {
  ANDROID_PLAY_STORE_URL,
  CHROME_WEBSTORE_DOWNLOAD_URL,
  IOS_APP_STORE_URL,
} from "@/features/onboarding/types";
import { useThemeState } from "@/features/ui-theme/ui/provider";
export { Capabilities } from "./capabilities";
import { HERO_PREVIEW_SLUG } from "@/features/demo-mode/types";

function Preview() {
  const { isDark } = useThemeState();
  return (
    // oxlint-disable-next-line react/iframe-missing-sandbox -- The same-origin dashboard preview uses app scripts and storage.
    <iframe
      title="Saved items in Memex"
      src={`/dashboard?demo=${HERO_PREVIEW_SLUG}&cards=capture&uiTheme=${isDark ? "dark" : "light"}`}
      loading="lazy"
      height="560"
      className="block w-full"
    />
  );
}

const browsers = ["Brave", "Edge", "Arc", "Opera", "Vivaldi", "Chromium"];
const mobileApps = [
  { label: "iOS", icon: "apple", href: IOS_APP_STORE_URL },
  { label: "Android", icon: "android", href: ANDROID_PLAY_STORE_URL },
] as const;

function InstallCards() {
  return (
    <div className="mx-auto mt-8 flex max-w-2xl flex-col gap-3 md:flex-row md:gap-6">
      <Card
        className="group flex-1"
        render={
          <a
            href={CHROME_WEBSTORE_DOWNLOAD_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Install browser extension for Chrome and other Chromium browsers"
          />
        }
      >
        <CardPanel className="flex flex-col items-center justify-center">
          <div className="flex h-8 items-center gap-2 sm:gap-3">
            <Icon icon="chrome" originalImage size={24} />
            {browsers.map((browser) => (
              <img
                key={browser}
                src={`/public/files/images/browser-logos/${browser.toLowerCase()}.png`}
                alt={browser}
                width={24}
                height={24}
              />
            ))}
          </div>
          <CardTitle className="mt-4">
            <span className="group-hover:underline">
              Install browser extension
            </span>
          </CardTitle>
        </CardPanel>
      </Card>
      <div className="grid grid-cols-2 gap-3 md:w-72">
        {mobileApps.map(({ label, icon, href }) => (
          <Card
            key={label}
            className="group"
            render={
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Get Memex for ${label}`}
              />
            }
          >
            <CardPanel className="flex flex-col items-center justify-center">
              <Icon icon={icon} size={32} />
              <CardTitle className="mt-4">
                <span className="group-hover:underline">{label}</span>
              </CardTitle>
            </CardPanel>
          </Card>
        ))}
      </div>
    </div>
  );
}

export function Capture() {
  return (
    <>
      <div id="feature-annotate" className="scroll-mt-20">
        <Preview />
      </div>
      <InstallCards />
    </>
  );
}
