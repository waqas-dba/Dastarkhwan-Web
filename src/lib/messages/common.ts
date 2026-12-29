import type { MessageNamespace } from "./messages";

/** Shared shell / navigation / common-action words (English
 *  only). Imported only by lazy shell and page chunks — never by
 *  the entry — so the customer first load does not carry the
 *  dictionary. */
const en = {
  // Shell chrome
  "shell.mainMenu": "Main menu",
  "shell.workspace": "Workspace",
  "shell.restaurantWorkspace": "RESTAURANT WORKSPACE",
  "shell.business": "Business",
  "shell.workingBranch": "Working branch:",
  "shell.workingBranchAll": "Working branch: All branches",
  "shell.loading": "Loading…",
  "shell.openFullMenu": "Open full menu",
  "shell.closeMenu": "Close menu",
  "shell.expandMenu": "Expand menu",
  "shell.collapseMenu": "Collapse menu",
  "shell.collapse": "Collapse",
  "shell.signOut": "Sign out",
  "shell.signingOut": "Signing out…",
  "shell.findScreen": "Find a screen",
  "shell.findScreenHint": "Find a screen… try “tax”",
  "shell.noScreenMatches": "No screen matches “{query}”.",
  "shell.alerts": "Alerts",
  "shell.alertsUnread": "Alerts, {count} unread",
  "shell.unread": "{label}, {count} unread",
  "shell.groupUnread": "{group} group, {count} unread",
  "shell.group": "{group} group",
  "shell.groupMenu": "{group} menu",
  "shell.more": "More",
  "shell.pinned": "Pinned",
  "shell.quickMenu": "Quick menu",
  "shell.new": "New",
  "shell.newOrder": "New order",
  "shell.goHome": "Go to Home",
  "shell.accountSettings": "Account settings",
  "shell.switchBusinessFailed": "Could not switch business just now. Please try again in a moment.",
  "shell.skipToContent": "Skip to content",
  "shell.breadcrumb": "Breadcrumb",
  "shell.closeSearch": "Close search",
  "shell.screens": "Screens",
  "shell.findScreenHintLong": "Find a screen… try “tax” or “riders”",
  "shell.noScreenMatchesHint": "No screen matches “{query}”. Try a plain word like orders, menu, tax or staff.",
  // Platform shell
  "platform.word": "Platform",
  "platform.staffWorkspace": "Staff workspace",
  "platform.privilegedLogged": "Privileged actions are logged",
  "platform.sections": "Platform sections",
  "platform.administration": "Platform administration",
  "platform.internalAdministration": "Internal administration",
  "platform.menu": "Menu",
  "platform.closeMenu": "Close platform menu",
  "platform.skip": "Skip to platform workspace",
  "platform.signedInAs": "Signed in as {roles}",
  "platform.myProfile": "My profile",
  // Common actions / states (shared buttons and page furniture)
  "common.tryAgain": "Try again",
} as const;

export type CommonKey = keyof typeof en;

export const commonMessages: MessageNamespace<CommonKey> = en;
