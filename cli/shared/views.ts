// What the dashboard's API sends: the contract's shapes, owned here. The server converts its
// own model to these, so a change inside orca stays inside until the contract is changed on
// purpose; the page knows only these. Pure, like the rest of shared/.
import type { State } from "./project";

export type SessionView = { project: string; id: string; title: string; updated: number };

export type TerminalView = {
  name: string;
  /** How many windows show it right now */
  attached: number;
  /** Last input or output, ms since epoch */
  active: number;
  /** What's running in it, e.g. claude or bash */
  command: string;
  /** The title the program running in it set, if any */
  title: string | null;
};

/** Where the forwards proxy listens, and whether it runs */
export type ProxyView = { port: number; ports: number[]; running: boolean };

/** Orca's certificate authority for HTTPS forwards, and the command that makes this Mac trust it (null where orca knows none) */
export type CertificateAuthority = { file: string; trust: string | null };

export type InfoView = {
  version: string;
  proxy: ProxyView;
  ca: CertificateAuthority;
  /** Where a new project's code goes, with <name> for its name */
  newProjectFolder: string;
};

/** A forwarded port: its usual address, and any extra ones with whether the Mac sends their hostname to itself */
export type ForwardView = { port: number; url: string; urls: { url: string; pointsHere: boolean }[] };

export type ProjectView = {
  name: string;
  folder: string | null;
  state: State;
  imageUpdate: boolean;
  managed: boolean;
  forwards: ForwardView[];
  /** How many terminals are open in its container */
  terminalCount: number;
  /** Started with orca up: it runs until stopped, terminals or not */
  keptUp: boolean;
  lastUsed: number;
};

export type ProjectDetail = ProjectView & {
  sessions: SessionView[];
  /** Open terminals; null when its container is from an image before terminals */
  terminals: TerminalView[] | null;
  image: { container: string | null; newest: string | null };
};

/** Where a box setting comes from */
export type SettingSource = "project" | "defaults" | "orca";

/** A project's box settings: what its container gets and where each comes from, its own, what it uses, and what Docker has in all */
export type BoxSettingsView = {
  memory: number;
  cpus: number;
  from: { memory: SettingSource; cpus: SettingSource };
  own: { memory?: string; cpus?: number };
  used: string | null;
  total: { memory: number; cpus: number } | null;
};

/** Something orca tells the user: plain text, and the command that fixes it, if any */
export type MessageView = { text: string; fix?: string };
/** What an action did, and anything to know even though it worked */
export type ActionResult = { outcome: MessageView; warnings: MessageView[] };
export type ApiError = {
  error: string;
  fix?: string;
  /** When orca's machinery failed rather than the request: what the doctor's checks found not passing, each with its fix */
  findings?: MessageView[];
  /** And what to try next, in order, as lines */
  recover?: string[];
};

/** How a doctor's check stands: passing, to look at, failing, or not checked because one it needs isn't working */
export type CheckStatus = "pass" | "warn" | "fail" | "not checked";
/** A doctor's check: what it's about, how it stands, its line, and the fix when it isn't passing */
export type CheckView = { about: string; status: CheckStatus; text: string; fix?: string };
/** The doctor's checks, lowest layer first, and how they stand as a whole */
export type DoctorView = { status: "pass" | "warn" | "fail"; checks: CheckView[] };
