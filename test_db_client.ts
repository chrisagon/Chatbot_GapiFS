import { initializeApp } from "firebase/app";
import { getFirestore, doc, setDoc } from "firebase/firestore";
import fs from "fs";

async function test() {
  const config = JSON.parse(fs.readFileSync("firebase-applet-config.json", "utf-8"));
  const app = initializeApp(config);
  const db = getFirestore(app, config.firestoreDatabaseId); // Use second arg for databaseId
  try {
    await setDoc(doc(db, "app_state", "test_client"), { hello: "world" });
    console.log("SUCCESS CLIENT SDK");
  } catch (e: any) {
    console.error("FAIL CLIENT SDK:", e);
  }
}
test();
