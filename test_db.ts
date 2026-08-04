import { initializeApp, applicationDefault } from "firebase-admin/app";
import { initializeFirestore } from "firebase-admin/firestore";

async function test() {
  const app = initializeApp({
    credential: applicationDefault(),
    projectId: "gen-lang-client-0618069108",
  });
  
  const db = initializeFirestore(app, { preferRest: true }, "ai-studio-4d80353d-76e1-4a5b-86f0-10a1da73857f");
  
  try {
    await db.collection("test").doc("doc").set({ hello: "world" });
    console.log("SUCCESS DB 1 REST");
  } catch (e: any) {
    console.error("FAIL DB 1 REST:", e.message);
  }
}
test();
