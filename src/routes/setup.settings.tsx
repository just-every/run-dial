import { useState } from "react";
import { EntitlementsCard } from "../core/features/payments/ui/entitlements-card";
import { StripeConnectionCard } from "../core/features/payments/ui/stripe-connection-card";
import { PersonErasureCard } from "../core/features/erasure/ui/person-erasure";
import { MoveInCard } from "../core/features/move-in/ui/move-in-card";
import { OldSchedulerCard } from "../core/features/move-in/ui/old-scheduler-card";
import { SwitchOverCard } from "../core/features/move-in/ui/switch-over-card";
import { createFileRoute } from "@tanstack/react-router";
import { EmbedSettingsCard } from "../core/features/embeds/ui/embed-settings";
import { SettingsPage } from "../core/features/operators/ui/settings-page";
import { BlockedAddressesCard } from "../core/features/public-abuse/ui/blocked-addresses";
import { MailPreferencesCard } from "../core/features/delivery/ui/mail-preferences";


export const Route = createFileRoute('/setup/settings' )({ codeSplitGroupings: [], component: SettingsRoute });

function SettingsRoute() {
  const { shell } = Route.useRouteContext();
  // The card beside it names the currency too, so a change starts it again.
  const [currency, setCurrency] = useState("");
  return <><SettingsPage paymentSettings={timezone => <><StripeConnectionCard timezone={timezone} onCurrencyChanged={setCurrency} /><EntitlementsCard key={currency} timezone={timezone} /></>} privacySettings={<PersonErasureCard />} embedSettings={<EmbedSettingsCard publicOrigin={shell.publicOrigin} />} blockingSettings={<BlockedAddressesCard />} mailPreferences={<MailPreferencesCard />} /><div className="mt-7"><MoveInCard /></div><SwitchOverCard className="mt-7" /><OldSchedulerCard className="mt-7" /></>;
}
