import { Fragment, useState } from "react";
import { ApiCredentialsCard } from "../core/features/api-credentials/ui/settings-card";
import { EntitlementsCard } from "../core/features/payments/ui/entitlements-card";
import { SalesConnectionCard } from "../core/features/sales-connection/ui/settings-card";
import { WebhookSettingsCard } from "../core/features/webhooks/ui/settings-card";
import { AnalyticsSettingsCard } from "../core/features/analytics/ui/settings-card";
import { NoticeDestinationsCard } from '../core/features/workspace-notices/ui/destinations-card';
import { AccountingCard } from "../core/features/payments/ui/accounting-card";
import { StripeConnectionCard } from "../core/features/payments/ui/stripe-connection-card";
import { PersonErasureCard } from "../core/features/erasure/ui/person-erasure";
import { MoveInCard } from "../core/features/move-in/ui/move-in-card";
import { SwitchOverCard } from "../core/features/move-in/ui/switch-over-card";
import { OldSchedulerCard } from "../core/features/move-in/ui/old-scheduler-card";
import { withEditorLeaf } from "../core/features/editor/editor-leaf";
import { createFileRoute } from "@tanstack/react-router";
import { EmbedSettingsCard } from "../core/features/embeds/ui/embed-settings";
import { SettingsPage } from "../core/features/operators/ui/settings-page";
import { BlockedAddressesCard } from "../core/features/public-abuse/ui/blocked-addresses";
import { MailPreferencesCard } from "../core/features/delivery/ui/mail-preferences";
import { ArchiveStatusCard } from "../core/features/portability/status-card";


export const Route = createFileRoute('/app/settings' )({ codeSplitGroupings: [], component: withEditorLeaf(SettingsRoute) });

function SettingsRoute() {
  const { shell } = Route.useRouteContext();
  // The cards beside it name the currency too, so a change starts them again.
  const [currency, setCurrency] = useState("");
  return <><SettingsPage paymentSettings={timezone => <><StripeConnectionCard timezone={timezone} onCurrencyChanged={setCurrency} /><Fragment key={currency}><EntitlementsCard timezone={timezone} /><AccountingCard /></Fragment><NoticeDestinationsCard /><SalesConnectionCard /><WebhookSettingsCard /><ApiCredentialsCard /><AnalyticsSettingsCard /></>} privacySettings={<PersonErasureCard />} embedSettings={<EmbedSettingsCard publicOrigin={shell.publicOrigin} />} blockingSettings={<BlockedAddressesCard />} mailPreferences={<MailPreferencesCard />} />{shell.canInspectArchive ? <ArchiveStatusCard /> : null}<div className="mt-7"><MoveInCard /></div><SwitchOverCard className="mt-7" /><OldSchedulerCard className="mt-7" /></>;}
