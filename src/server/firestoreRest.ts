import { existsSync, readFileSync } from "fs";
import path from "path";

interface FirebaseConfig {
  projectId: string;
  firestoreDatabaseId: string;
  apiKey?: string;
}

const configPath = path.join(process.cwd(), "firebase-applet-config.json");
let firebaseConfig: FirebaseConfig | null = null;
if (existsSync(configPath)) {
  firebaseConfig = JSON.parse(readFileSync(configPath, "utf-8"));
}

function getBaseUrl(): string {
  if (!firebaseConfig) {
    throw new Error("firebase-applet-config.json introuvable.");
  }
  const dbId = firebaseConfig.firestoreDatabaseId || "(default)";
  return `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${dbId}/documents`;
}

export function isFirestoreConfigured(): boolean {
  return Boolean(firebaseConfig?.projectId);
}

function toFsValue(val: any): any {
  if (val === null) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === "string") return { stringValue: val };
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter((v) => v !== undefined).map(toFsValue),
      },
    };
  }
  if (typeof val === "object") {
    return {
      mapValue: {
        fields: toFsFields(val),
      },
    };
  }
  return { stringValue: String(val) };
}

function toFsFields(obj: Record<string, any>): Record<string, any> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFsValue(v);
    }
  }
  return fields;
}

function fromFsValue(val: any): any {
  if (!val || typeof val !== "object") return null;
  if ("nullValue" in val) return null;
  if ("booleanValue" in val) return Boolean(val.booleanValue);
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("stringValue" in val) return String(val.stringValue);
  if ("timestampValue" in val) return String(val.timestampValue);
  if ("arrayValue" in val) {
    const values = val.arrayValue?.values || [];
    return values.map(fromFsValue);
  }
  if ("mapValue" in val) {
    return fromFsFields(val.mapValue?.fields || {});
  }
  return null;
}

function fromFsFields(fields: Record<string, any>): Record<string, any> {
  const obj: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields || {})) {
    obj[k] = fromFsValue(v);
  }
  return obj;
}

function buildHeaders(idToken?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (idToken) {
    headers["Authorization"] = `Bearer ${idToken}`;
  }
  return headers;
}

export async function fsGetDoc<T = Record<string, any>>(
  docPath: string,
  idToken?: string
): Promise<T | null> {
  if (!isFirestoreConfigured()) return null;
  const cleanPath = docPath.replace(/^\/+/, "");
  const url = `${getBaseUrl()}/${cleanPath}`;
  const res = await fetch(url, {
    method: "GET",
    headers: buildHeaders(idToken),
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Firestore GET ${cleanPath} failed (${res.status}): ${errText}`);
  }
  const json = await res.json();
  return fromFsFields(json.fields || {}) as T;
}

export async function fsSetDoc(
  docPath: string,
  data: Record<string, any>,
  idToken?: string
): Promise<void> {
  if (!isFirestoreConfigured()) return;
  const cleanPath = docPath.replace(/^\/+/, "");
  const url = `${getBaseUrl()}/${cleanPath}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: buildHeaders(idToken),
    body: JSON.stringify({ fields: toFsFields(data) }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Firestore SET ${cleanPath} failed (${res.status}): ${errText}`);
  }
}

export async function fsCreateDoc(
  docPath: string,
  data: Record<string, any>,
  idToken: string
): Promise<{ created: boolean }> {
  if (!isFirestoreConfigured()) return { created: true };
  const cleanPath = docPath.replace(/^\/+/, "");
  const url = `${getBaseUrl()}/${cleanPath}?currentDocument.exists=false`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: buildHeaders(idToken),
    body: JSON.stringify({ fields: toFsFields(data) }),
  });
  if (res.status === 409 || res.status === 412) {
    return { created: false };
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Firestore CREATE ${cleanPath} failed (${res.status}): ${errText}`);
  }
  return { created: true };
}

export async function fsDeleteDoc(docPath: string, idToken?: string): Promise<void> {
  if (!isFirestoreConfigured()) return;
  const cleanPath = docPath.replace(/^\/+/, "");
  const url = `${getBaseUrl()}/${cleanPath}`;
  const res = await fetch(url, {
    method: "DELETE",
    headers: buildHeaders(idToken),
  });
  if (res.status === 404) return;
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Firestore DELETE ${cleanPath} failed (${res.status}): ${errText}`);
  }
}

export async function fsListCollection<T = Record<string, any>>(
  collectionPath: string,
  idToken?: string
): Promise<T[]> {
  if (!isFirestoreConfigured()) return [];
  const cleanPath = collectionPath.replace(/^\/+/, "");
  const results: T[] = [];
  let pageToken = "";

  do {
    const url = `${getBaseUrl()}/${cleanPath}?pageSize=200${
      pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""
    }`;
    const res = await fetch(url, {
      method: "GET",
      headers: buildHeaders(idToken),
    });
    if (res.status === 404) return [];
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Firestore LIST ${cleanPath} failed (${res.status}): ${errText}`);
    }
    const json = await res.json();
    for (const docItem of json.documents || []) {
      results.push(fromFsFields(docItem.fields || {}) as T);
    }
    pageToken = json.nextPageToken || "";
  } while (pageToken);

  return results;
}

export async function fsQueryByField<T = Record<string, any>>(
  collectionId: string,
  fieldPath: string,
  value: string | boolean | number,
  idToken: string,
  parentPath = ""
): Promise<T[]> {
  if (!isFirestoreConfigured()) return [];
  const cleanParent = parentPath ? `/${parentPath.replace(/^\/+/, "")}` : "";
  const url = `${getBaseUrl()}${cleanParent}:runQuery`;
  const res = await fetch(url, {
    method: "POST",
    headers: buildHeaders(idToken),
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath },
            op: "EQUAL",
            value: toFsValue(value),
          },
        },
      },
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Firestore QUERY ${collectionId} failed (${res.status}): ${errText}`);
  }
  const rows = (await res.json()) as any[];
  const items: T[] = [];
  for (const row of rows) {
    if (row.document?.fields) {
      items.push(fromFsFields(row.document.fields) as T);
    }
  }
  return items;
}
