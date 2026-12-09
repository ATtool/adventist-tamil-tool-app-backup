import { initializeApp, getApps, getApp } from "firebase/app";
import { getDatabase } from "firebase/database";
import { getAuth, initializeAuth, getReactNativePersistence } from "firebase/auth";
import AsyncStorage from "@react-native-async-storage/async-storage";

// ATT-v2 Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyBOjvoWoqIq-DvjM1WWoNjFYQfY5kPryEA",
  authDomain: "att-v2.firebaseapp.com",
  databaseURL: "https://att-v2-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "att-v2",
  storageBucket: "att-v2.firebasestorage.app",
  messagingSenderId: "123740727661",
  appId: "1:123740727661:web:cc87dca377c0feadee5264",
  measurementId: "G-L6VWR0QLCM"
};

export const WEB_CLIENT_ID = "123740727661-dv9ldich8re8r03e7fabndu0rj3uq7bu.apps.googleusercontent.com";

export const ADMIN_EMAILS = [
  "kedwikmaji777@gmail.com",
  "pastorkedwik@gmail.com",
  "adventisttamiltool@gmail.com",
];

export const isAdminEmail = (email) => {
  if (!email || typeof email !== "string") return false;
  return ADMIN_EMAILS.includes(email.trim().toLowerCase());
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

let authInstance;
try {
  if (typeof getReactNativePersistence === "function") {
    authInstance = initializeAuth(app, {
      persistence: getReactNativePersistence(AsyncStorage),
    });
  } else {
    authInstance = getAuth(app);
  }
} catch (error) {
  // Fast refresh or already initialized
  authInstance = getAuth(app);
}

export const auth = authInstance;
export const db = getDatabase(app);
export default app;
