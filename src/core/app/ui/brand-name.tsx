import branding from "../../../branding.json";

// The runtime suffix sits beside the name so it stays visible when the name wraps.
export function BrandName({ ready = true }: { ready?: boolean }) {
  return <span className="app-brand-name" data-rer-name={ready || undefined}><span>{branding.name}</span></span>;
}
