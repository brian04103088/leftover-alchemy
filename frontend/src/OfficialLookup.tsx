import { ArrowUpRight, MapPinned, Smartphone } from "lucide-react";
import type { ReactNode } from "react";
import "./official.css";

// Keep every destination fixed. A store name is only ever rendered locally.
const destinations = {
  family: "https://nevent.family.com.tw/map/",
  seven: "https://www.7-11.com.tw/event/lovefood/",
  familyApp:
    "https://app3.family.com.tw/home/RedirectApp?awq=MjAyMTA2MzAy&type=map_module",
  openpointIOS: "https://apps.apple.com/tw/app/id1014238801",
  openpointAndroid:
    "https://play.google.com/store/apps/details?id=tw.net.pic.m.openpoint&hl=zh_TW",
} as const;

const brands = {
  family: {
    prefix: "全家 ",
    name: "全家地圖趣",
    guide: "全家 App → 地圖趣 → 友善食光地圖",
  },
  seven: {
    prefix: "7-ELEVEN ",
    name: "7-ELEVEN i珍食",
    guide: "OPENPOINT App → i珍食地圖",
  },
};

function OfficialLink({
  to,
  children,
  label,
}: {
  to: keyof typeof destinations;
  children: ReactNode;
  label?: string;
}) {
  return (
    <a
      href={destinations[to]}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      aria-label={label}
    >
      {children}
      <ArrowUpRight aria-hidden />
    </a>
  );
}

function Guide({
  brand,
  children,
}: {
  brand: keyof typeof brands;
  children: ReactNode;
}) {
  const { name, guide } = brands[brand];
  return (
    <div className={"lookup-brand " + brand}>
      <OfficialLink to={brand}>
        <strong>{name}</strong>官方說明
      </OfficialLink>
      <p>{guide}</p>
      <div className="lookup-apps">{children}</div>
    </div>
  );
}

export function OfficialLookup() {
  return (
    <section className="card official-panel" aria-labelledby="official-title">
      <div className="heading">
        <h2 id="official-title">
          <span className="tile">
            <MapPinned aria-hidden />
          </span>
          到官方查庫存
        </h2>
        <p>本站不顯示官方庫存，實際數量以門市現場為準。</p>
      </div>
      <div className="lookup-guides">
        <Guide brand="family">
          <OfficialLink to="familyApp">
            <Smartphone aria-hidden />
            開啟全家 App
          </OfficialLink>
          <span>每 30 分鐘更新</span>
        </Guide>
        <Guide brand="seven">
          <span>下載 OPENPOINT</span>
          <OfficialLink to="openpointIOS" label="下載 OPENPOINT（iOS）">
            iOS
          </OfficialLink>
          <OfficialLink to="openpointAndroid" label="下載 OPENPOINT（Android）">
            Android
          </OfficialLink>
        </Guide>
      </div>
    </section>
  );
}

function brandOf(store: string) {
  const brand = store.startsWith(brands.family.prefix)
    ? "family"
    : store.startsWith(brands.seven.prefix)
      ? "seven"
      : undefined;
  return brand;
}

export function StoreGuide({ store }: { store: string }) {
  const brand = brandOf(store);
  if (!brand) return null;
  const { guide, prefix } = brands[brand];
  return (
    <p className="store-guide">
      {guide}
      <br />
      請核對店名「<span>{store.slice(prefix.length)}</span>」與地址。
    </p>
  );
}

export function StoreLookup({ store }: { store: string }) {
  const brand = brandOf(store);
  if (!brand) return null;
  const { name } = brands[brand];
  return (
    <div className="store-lookup">
      <OfficialLink
        to={brand}
        label={name + "官方說明，請在 App 內核對" + store}
      >
        {name}官方說明
      </OfficialLink>
    </div>
  );
}
