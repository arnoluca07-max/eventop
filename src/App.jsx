import React, { useState, useEffect, useRef, useMemo } from 'react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  addDoc,
  onSnapshot,
  collection,
  serverTimestamp
} from 'firebase/firestore';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Copy,
  Crown,
  DollarSign,
  Flame,
  Instagram,
  Key,
  Layers,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  Plus,
  RefreshCw,
  Send,
  Shield,
  ShieldCheck,
  Sparkles,
  Ticket,
  TrendingUp,
  UserCheck,
  Users,
  Zap
} from 'lucide-react';

const CREATOR_OWNER_NAME = "Luca Arnò";
const CREATOR_EMAIL = "owner@eventops.ai";
const CREATOR_MASTER_KEY = "Brasilia1!";

const getEnv = (key, fallback = "") => {
  try {
    if (import.meta && import.meta.env && import.meta.env[key]) {
      return import.meta.env[key];
    }
  } catch {
    // ignore
  }
  return fallback;
};

const firebaseConfig = {
  apiKey: getEnv('VITE_FIREBASE_API_KEY', "demo-key"),
  authDomain: getEnv('VITE_FIREBASE_AUTH_DOMAIN', "demo.firebaseapp.com"),
  projectId: getEnv('VITE_FIREBASE_PROJECT_ID', "demo-eventops"),
  storageBucket: getEnv('VITE_FIREBASE_STORAGE_BUCKET', "demo.appspot.com"),
  messagingSenderId: getEnv('VITE_FIREBASE_MESSAGING_SENDER_ID', "000000000"),
  appId: getEnv('VITE_FIREBASE_APP_ID', "1:000000000:web:000000000")
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const appId = 'eventops-control-room';

const generateRoomCode = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < 6; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
};

const generateActivationPin = () => {
  const num = Math.floor(100000 + Math.random() * 900000);
  return `EVT-${num}`;
};

const computeDaysUntilDate = (dateStr, fallbackDays = 7) => {
  if (!dateStr) return Math.max(0, Number(fallbackDays) || 0);
  const target = new Date(`${dateStr}T23:59:59`);
  if (Number.isNaN(target.getTime())) return Math.max(0, Number(fallbackDays) || 0);
  const diffMs = target.getTime() - Date.now();
  return Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
};

async function hashCredential(value) {
  try {
    if (typeof window !== 'undefined' && window.crypto && window.crypto.subtle) {
      const enc = new TextEncoder();
      const buf = await window.crypto.subtle.digest('SHA-256', enc.encode(value));
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // ignore
  }
  return `fallback_${value.length}_${value.split('').reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7)}`;
}

async function deriveRoomAesKey(roomCode, extraPassphrase = '') {
  const enc = new TextEncoder();
  const material = `${roomCode.toUpperCase()}::EVENTOPS_E2EE_V1::${extraPassphrase.trim()}`;
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(material),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: enc.encode(`SALT_${roomCode.toUpperCase()}`),
      iterations: 100000,
      hash: 'SHA-256'
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptPrivateMessage(plainText, roomCode, extraPassphrase = '') {
  const key = await deriveRoomAesKey(roomCode, extraPassphrase);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const enc = new TextEncoder();
  const cipherBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    enc.encode(plainText)
  );
  return {
    iv: Array.from(iv),
    ciphertext: Array.from(new Uint8Array(cipherBuffer))
  };
}

async function decryptPrivateMessage(payload, roomCode, extraPassphrase = '') {
  if (!payload || !Array.isArray(payload.iv) || !Array.isArray(payload.ciphertext)) {
    return '[Messaggio cifrato]';
  }
  try {
    const key = await deriveRoomAesKey(roomCode, extraPassphrase);
    const iv = new Uint8Array(payload.iv);
    const data = new Uint8Array(payload.ciphertext);
    const plainBuffer = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      data
    );
    return new TextDecoder().decode(plainBuffer);
  } catch {
    return '[Verifica passphrase stanza per decifrare]';
  }
}

async function processAICommand(userMessage, userName, currentRoomState, activeRisks, igData = {}) {
  const apiKey = getEnv('VITE_GEMINI_API_KEY', "");
  const totalCosts = (currentRoomState.costs || []).reduce((acc, c) => acc + (Number(c.amount) || 0), 0);
  const totalRevenue = (Number(currentRoomState.presaleRevenue) || 0) + (Number(currentRoomState.doorRevenue) || 0);
  const totalPaidTickets = (Number(currentRoomState.presaleCount) || 0) + (Number(currentRoomState.doorCount) || 0);
  const basePrice = Number(currentRoomState.baseTicketPrice) || 15;
  const bepTickets = basePrice > 0 ? Math.ceil(totalCosts / basePrice) : 0;
  const missingTickets = Math.max(0, bepTickets - totalPaidTickets);

  if (!apiKey) {
    return {
      reply: `Analisi per "${currentRoomState.eventName}": incassi €${totalRevenue}, costi €${totalCosts}, saldo €${totalRevenue - totalCosts}. Servono circa ${missingTickets} ingressi a €${basePrice} per coprire i costi. Contenuti IG tracciati: ${(igData.posts || []).length}.`,
      syncSummary: `Saldo: €${totalRevenue - totalCosts}`,
      newCosts: [],
      presaleDeltaCount: 0,
      presaleDeltaRevenue: 0,
      doorDeltaCount: 0,
      doorDeltaRevenue: 0,
      freeEntriesDelta: 0,
      newRisks: []
    };
  }

  const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`;
  const systemInstruction = `Sei il CFO e Direttore Operativo AI di EventOps AI (progetto di ${CREATOR_OWNER_NAME}). Rispondi in italiano in JSON valido.`;
  const prompt = `${userMessage}\nEvento: ${currentRoomState.eventName}, Costi: €${totalCosts}, Incassi: €${totalRevenue}, Ticket paganti: ${totalPaidTickets}, Criticità aperte: ${activeRisks.filter(r => r.status !== 'RISOLTA').length}`;

  try {
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        systemInstruction: { parts: [{ text: systemInstruction }] },
        generationConfig: { responseMimeType: "application/json" }
      })
    });
    const result = await response.json();
    const rawText = result?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    return JSON.parse(rawText);
  } catch {
    return {
      reply: `Stato attuale "${currentRoomState.eventName}": incassi €${totalRevenue} su €${totalCosts} di costi (mancano ${missingTickets} ticket al pareggio).`,
      syncSummary: "",
      newCosts: [],
      presaleDeltaCount: 0,
      presaleDeltaRevenue: 0,
      doorDeltaCount: 0,
      doorDeltaRevenue: 0,
      freeEntriesDelta: 0,
      newRisks: []
    };
  }
}

export default function App() {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [memberName, setMemberName] = useState('');

  const [accountSession, setAccountSession] = useState(null);
  const [authScreenMode, setAuthScreenMode] = useState('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [activationPinInput, setActivationPinInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [authSuccess, setAuthSuccess] = useState('');
  const [isAuthSubmitting, setIsAuthSubmitting] = useState(false);

  const [showOwnerConsole, setShowOwnerConsole] = useState(false);
  const [allPlatformUsers, setAllPlatformUsers] = useState([]);
  const [allPlatformRooms, setAllPlatformRooms] = useState([]);
  const [creatorNotifications, setCreatorNotifications] = useState([]);
  const [platformTelemetry, setPlatformTelemetry] = useState({ totalViews: 0, totalLogins: 0, totalRoomEnters: 0 });
  const [pinTargetEmail, setPinTargetEmail] = useState('');
  const [pinTargetPhone, setPinTargetPhone] = useState('');
  const [generatedPinPreview, setGeneratedPinPreview] = useState('');

  const [authFirstName, setAuthFirstName] = useState('');
  const [authLastName, setAuthLastName] = useState('');
  const [authAge, setAuthAge] = useState('');
  const [authBirthDate, setAuthBirthDate] = useState('');
  const [authPhone, setAuthPhone] = useState('');

  const [roomCode, setRoomCode] = useState('');
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [lobbyMode, setLobbyMode] = useState('create');
  const [newEventName, setNewEventName] = useState('');
  const [newEventLocation, setNewEventLocation] = useState('');
  const [newEventDate, setNewEventDate] = useState('');
  const [newCapacity, setNewCapacity] = useState('250');
  const [newBasePrice, setNewBasePrice] = useState('15');
  const [newDaysLeft, setNewDaysLeft] = useState('7');
  const [lobbyError, setLobbyError] = useState('');
  const [isEnteringRoom, setIsEnteringRoom] = useState(false);

  const [roomData, setRoomData] = useState(null);
  const [messages, setMessages] = useState([]);
  const [risks, setRisks] = useState([]);
  const [activityLogs, setActivityLogs] = useState([]);
  const [registrationForms, setRegistrationForms] = useState([]);
  const [registrations, setRegistrations] = useState([]);
  const [igPosts, setIgPosts] = useState([]);
  const [privateEncryptedMsgs, setPrivateEncryptedMsgs] = useState([]);
  const [decryptedPrivateMap, setDecryptedPrivateMap] = useState({});

  const [leftTab, setLeftTab] = useState('hud');
  const [rightTab, setRightTab] = useState('ai');
  const [copiedCode, setCopiedCode] = useState(false);

  const [chatInput, setChatInput] = useState('');
  const [isAiThinking, setIsAiThinking] = useState(false);
  const [privateChatInput, setPrivateChatInput] = useState('');
  const [e2eePassphrase, setE2eePassphrase] = useState('');
  const [unreadPrivateCount, setUnreadPrivateCount] = useState(0);

  const [quickCostLabel, setQuickCostLabel] = useState('');
  const [quickCostAmount, setQuickCostAmount] = useState('');
  const [quickRiskText, setQuickRiskText] = useState('');
  const [quickRiskPriority, setQuickRiskPriority] = useState('ALTA');

  const [formTitle, setFormTitle] = useState('');
  const [formCategory, setFormCategory] = useState('LISTA_PISTA');
  const [formPrice, setFormPrice] = useState('15');
  const [formIsFreeEntry, setFormIsFreeEntry] = useState(false);
  const [formCustomFieldLabel, setFormCustomFieldLabel] = useState('Nome Tavolo / PR');
  const [activeFillFormId, setActiveFillFormId] = useState('');
  const [guestNameInput, setGuestNameInput] = useState('');
  const [guestPhoneInput, setGuestPhoneInput] = useState('');
  const [guestPartySizeInput, setGuestPartySizeInput] = useState('1');
  const [guestCustomValueInput, setGuestCustomValueInput] = useState('');
  const [selectedListFilter, setSelectedListFilter] = useState('ALL');
  const [copiedFormSchemaId, setCopiedFormSchemaId] = useState('');

  const [igHandleInput, setIgHandleInput] = useState('');
  const [igFollowersInput, setIgFollowersInput] = useState('');
  const [igPostType, setIgPostType] = useState('STORIA');
  const [igPostTitle, setIgPostTitle] = useState('');
  const [igPostViews, setIgPostViews] = useState('');
  const [igPostLikes, setIgPostLikes] = useState('');
  const [commAdvice, setCommAdvice] = useState(null);
  const [isGeneratingCommAdvice, setIsGeneratingCommAdvice] = useState(false);

  const chatEndRef = useRef(null);
  const privateChatEndRef = useRef(null);
  const prevPrivateCountRef = useRef(0);
  const pageViewRecordedRef = useRef(false);

  useEffect(() => {
    const initAuth = async () => {
      try {
        await signInAnonymously(auth);
      } catch (err) {
        console.error("Errore auth:", err);
      } finally {
        setAuthLoading(false);
      }
    };
    initAuth();
    const unsub = onAuthStateChanged(auth, (u) => setUser(u));
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user || pageViewRecordedRef.current) return;
    pageViewRecordedRef.current = true;
    const trackView = async () => {
      try {
        const statsRef = doc(db, 'artifacts', appId, 'public', 'data', 'platform_meta', 'stats');
        const snap = await getDoc(statsRef);
        if (snap.exists()) {
          await updateDoc(statsRef, { totalViews: (Number(snap.data().totalViews) || 0) + 1 });
        } else {
          await setDoc(statsRef, { totalViews: 1, totalLogins: 0, totalRoomEnters: 0 });
        }
      } catch {
        // ignore
      }
    };
    trackView();
  }, [user]);

  useEffect(() => {
    if (!user || !accountSession?.isOwner) return;
    const usersCol = collection(db, 'artifacts', appId, 'public', 'data', 'platform_users');
    const roomsCol = collection(db, 'artifacts', appId, 'public', 'data', 'rooms');
    const notifsCol = collection(db, 'artifacts', appId, 'public', 'data', 'creator_notifications');
    const statsDoc = doc(db, 'artifacts', appId, 'public', 'data', 'platform_meta', 'stats');

    const unsubUsers = onSnapshot(usersCol, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (b.lastLoginAtMs || b.createdAtMs || 0) - (a.lastLoginAtMs || a.createdAtMs || 0));
      setAllPlatformUsers(list);
    });
    const unsubRooms = onSnapshot(roomsCol, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      setAllPlatformRooms(list);
    });
    const unsubNotifs = onSnapshot(notifsCol, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      setCreatorNotifications(list);
    });
    const unsubStats = onSnapshot(statsDoc, (snap) => {
      if (snap.exists()) setPlatformTelemetry(snap.data());
    });

    return () => {
      unsubUsers();
      unsubRooms();
      unsubNotifs();
      unsubStats();
    };
  }, [user, accountSession]);

  useEffect(() => {
    if (!user || !roomCode) return;

    const roomDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'rooms', `room_${roomCode}`);
    const msgsColRef = collection(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_messages`);
    const risksColRef = collection(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_risks`);
    const logsColRef = collection(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_logs`);
    const formsColRef = collection(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_forms`);
    const regsColRef = collection(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_registrations`);
    const igColRef = collection(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_ig_posts`);
    const privColRef = collection(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_private_chat`);

    const unsubRoom = onSnapshot(roomDocRef, (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        setRoomData(d);
        setIgHandleInput(prev => prev || d.instagramHandle || '');
        setIgFollowersInput(prev => prev || (d.instagramFollowers ? String(d.instagramFollowers) : ''));
      }
    });
    const unsubMsgs = onSnapshot(msgsColRef, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
      setMessages(list);
    });
    const unsubRisks = onSnapshot(risksColRef, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      setRisks(list);
    });
    const unsubLogs = onSnapshot(logsColRef, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      setActivityLogs(list.slice(0, 12));
    });
    const unsubForms = onSnapshot(formsColRef, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      setRegistrationForms(list);
      if (list.length > 0) setActiveFillFormId(prev => prev || list[0].id);
    });
    const unsubRegs = onSnapshot(regsColRef, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      setRegistrations(list);
    });
    const unsubIg = onSnapshot(igColRef, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      setIgPosts(list);
    });
    const unsubPriv = onSnapshot(privColRef, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
      setPrivateEncryptedMsgs(list);
    });

    return () => {
      unsubRoom();
      unsubMsgs();
      unsubRisks();
      unsubLogs();
      unsubForms();
      unsubRegs();
      unsubIg();
      unsubPriv();
    };
  }, [user, roomCode]);

  useEffect(() => {
    if (!roomCode) return;
    let active = true;
    const decodeAll = async () => {
      const map = {};
      for (const item of privateEncryptedMsgs) {
        map[item.id] = await decryptPrivateMessage(item.encrypted, roomCode, e2eePassphrase);
      }
      if (active) setDecryptedPrivateMap(map);
      if (privateEncryptedMsgs.length > prevPrivateCountRef.current) {
        const diff = privateEncryptedMsgs.length - prevPrivateCountRef.current;
        if (rightTab !== 'private_chat') setUnreadPrivateCount(c => c + diff);
      }
      prevPrivateCountRef.current = privateEncryptedMsgs.length;
    };
    decodeAll();
    return () => { active = false; };
  }, [privateEncryptedMsgs, roomCode, e2eePassphrase, rightTab]);

  useEffect(() => {
    if (rightTab === 'private_chat') setUnreadPrivateCount(0);
  }, [rightTab]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isAiThinking]);

  useEffect(() => {
    privateChatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [privateEncryptedMsgs, rightTab]);

  const incrementPlatformMetric = async (field) => {
    if (!user) return;
    try {
      const statsRef = doc(db, 'artifacts', appId, 'public', 'data', 'platform_meta', 'stats');
      const snap = await getDoc(statsRef);
      if (snap.exists()) {
        await updateDoc(statsRef, { [field]: (Number(snap.data()[field]) || 0) + 1 });
      } else {
        await setDoc(statsRef, {
          totalViews: 1,
          totalLogins: field === 'totalLogins' ? 1 : 0,
          totalRoomEnters: field === 'totalRoomEnters' ? 1 : 0
        });
      }
    } catch {
      // ignore
    }
  };

  const handleEmailPasswordLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    setAuthSuccess('');
    const cleanEmail = authEmail.trim().toLowerCase();
    if (!cleanEmail || !authPassword) {
      setAuthError("Inserisci email e password.");
      return;
    }
    setIsAuthSubmitting(true);
    try {
      const safeId = cleanEmail.replace(/[^a-z0-9]/g, '_');
      const userRef = doc(db, 'artifacts', appId, 'public', 'data', 'platform_users', safeId);
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        setAuthError("Account non trovato. Vai su 'Attiva PIN' per inviare i tuoi dati al creatore.");
        setIsAuthSubmitting(false);
        return;
      }
      const data = snap.data();
      const pwdHash = await hashCredential(authPassword);
      if (data.passwordHash !== pwdHash) {
        setAuthError("Password errata.");
        setIsAuthSubmitting(false);
        return;
      }
      if (!data.activated && !data.isOwner) {
        setAuthError("Account non ancora attivato dal creatore.");
        setAuthScreenMode('activate_pin');
        setIsAuthSubmitting(false);
        return;
      }
      await updateDoc(userRef, {
        loginCount: (Number(data.loginCount) || 0) + 1,
        lastLoginAtMs: Date.now()
      });
      await incrementPlatformMetric('totalLogins');
      const displayName = data.fullName || cleanEmail.split('@')[0];
      setMemberName(displayName);
      setAccountSession({
        email: cleanEmail,
        fullName: displayName,
        isOwner: Boolean(data.isOwner) || cleanEmail === CREATOR_EMAIL.toLowerCase(),
        activated: true
      });
    } catch {
      setAuthError("Errore durante l'accesso.");
    } finally {
      setIsAuthSubmitting(false);
    }
  };

  const handleActivateWithPin = async (e) => {
    e.preventDefault();
    setAuthError('');
    setAuthSuccess('');
    const cleanEmail = authEmail.trim().toLowerCase();
    const cleanPhone = authPhone.trim();
    const firstName = authFirstName.trim();
    const lastName = authLastName.trim();
    const ageNum = parseInt(authAge, 10);

    if (!firstName || !lastName || !ageNum || !authBirthDate || !cleanEmail || !cleanPhone) {
      setAuthError("Compila tutti i campi obbligatori.");
      return;
    }

    setIsAuthSubmitting(true);
    try {
      const notifsCol = collection(db, 'artifacts', appId, 'public', 'data', 'creator_notifications');
      await addDoc(notifsCol, {
        type: 'PIN_REQUEST',
        firstName,
        lastName,
        fullName: `${firstName} ${lastName}`.trim(),
        age: ageNum,
        birthDate: authBirthDate,
        email: cleanEmail,
        phone: cleanPhone,
        status: 'PENDING',
        createdAtMs: Date.now()
      });
      setAuthSuccess("Richiesta inviata al creatore! Riceverai il PIN non appena approvata.");
      setAuthFirstName('');
      setAuthLastName('');
      setAuthAge('');
      setAuthBirthDate('');
      setAuthPhone('');
    } catch {
      setAuthError("Errore durante l'invio della richiesta.");
    } finally {
      setIsAuthSubmitting(false);
    }
  };

  const handleCreatorAccessLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    if (activationPinInput.trim() !== CREATOR_MASTER_KEY) {
      setAuthError("PIN del creatore non valido.");
      return;
    }
    setIsAuthSubmitting(true);
    try {
      const ownerName = `${CREATOR_OWNER_NAME} (Owner)`;
      setMemberName(ownerName);
      setAccountSession({
        email: CREATOR_EMAIL,
        fullName: ownerName,
        isOwner: true,
        activated: true
      });
      setShowOwnerConsole(true);
      await incrementPlatformMetric('totalLogins');
    } finally {
      setIsAuthSubmitting(false);
    }
  };

  const handleOwnerGeneratePin = async (e) => {
    if (e) e.preventDefault();
    if (!user || !accountSession?.isOwner) return;
    const pinCode = generateActivationPin();
    const targetMail = pinTargetEmail.trim().toLowerCase();
    const targetPhone = pinTargetPhone.trim();
    await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'activation_pins', pinCode), {
      pin: pinCode,
      assignedEmail: targetMail,
      assignedPhone: targetPhone,
      createdBy: accountSession.email,
      createdAtMs: Date.now(),
      usedByEmail: null
    });
    setGeneratedPinPreview(pinCode);
    setPinTargetEmail('');
    setPinTargetPhone('');
  };

  const handleAcceptPinRequest = async (notif) => {
    if (!user || !accountSession?.isOwner || !notif?.id) return;
    const cleanEmail = (notif.email || '').trim().toLowerCase();
    const cleanPhone = (notif.phone || '').trim();
    const pinCode = generateActivationPin();
    const now = Date.now();

    await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'activation_pins', pinCode), {
      pin: pinCode,
      assignedEmail: cleanEmail,
      assignedPhone: cleanPhone,
      firstName: notif.firstName || '',
      lastName: notif.lastName || '',
      fullName: notif.fullName || '',
      age: notif.age || null,
      birthDate: notif.birthDate || '',
      createdBy: accountSession.email,
      createdAtMs: now,
      usedByEmail: null
    });

    if (cleanEmail) {
      const safeId = cleanEmail.replace(/[^a-z0-9]/g, '_');
      const userRef = doc(db, 'artifacts', appId, 'public', 'data', 'platform_users', safeId);
      const existing = await getDoc(userRef);
      if (existing.exists()) {
        await updateDoc(userRef, { activationPin: pinCode, activated: true });
      } else {
        await setDoc(userRef, {
          email: cleanEmail,
          firstName: notif.firstName || '',
          lastName: notif.lastName || '',
          fullName: notif.fullName || cleanEmail.split('@')[0],
          age: notif.age || null,
          birthDate: notif.birthDate || '',
          phone: cleanPhone,
          activationPin: pinCode,
          activated: true,
          isOwner: false,
          loginCount: 0,
          createdAtMs: now,
          lastLoginAtMs: 0
        });
      }
    }

    await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'creator_notifications', notif.id), {
      status: 'ACCEPTED',
      generatedPin: pinCode,
      handledAtMs: now
    });
    setGeneratedPinPreview(pinCode);
  };

  const handleRejectPinRequest = async (notifId) => {
    if (!user || !accountSession?.isOwner || !notifId) return;
    const { deleteDoc } = await import('firebase/firestore');
    await deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'creator_notifications', notifId));
  };

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    if (!user) return;
    if (!memberName.trim() || !newEventName.trim()) {
      setLobbyError("Inserisci nome/ruolo e nome dell'evento.");
      return;
    }
    setIsEnteringRoom(true);
    setLobbyError('');
    try {
      const code = generateRoomCode();
      const cap = Math.max(1, parseInt(newCapacity, 10) || 200);
      const price = Math.max(0, parseFloat(newBasePrice) || 15);
      const computedDays = newEventDate
        ? computeDaysUntilDate(newEventDate, newDaysLeft)
        : Math.max(0, parseInt(newDaysLeft, 10) || 7);
      const now = Date.now();

      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'rooms', `room_${code}`), {
        code,
        eventName: newEventName.trim(),
        eventLocation: newEventLocation.trim() || 'Location da definire',
        eventDate: newEventDate || '',
        capacity: cap,
        baseTicketPrice: price,
        daysUntilEvent: computedDays,
        instagramHandle: '',
        instagramFollowers: 0,
        costs: [],
        presaleCount: 0,
        presaleRevenue: 0,
        doorCount: 0,
        doorRevenue: 0,
        freeEntries: 0,
        members: [{ uid: user.uid, name: memberName.trim(), email: accountSession?.email || '', joinedAt: now }],
        createdByEmail: accountSession?.email || '',
        createdAt: serverTimestamp(),
        createdAtMs: now
      });

      await incrementPlatformMetric('totalRoomEnters');
      await addDoc(collection(db, 'artifacts', appId, 'public', 'data', `room_${code}_messages`), {
        senderType: 'ai',
        senderName: 'EventOps AI (CFO)',
        text: `Control Room attiva per "${newEventName.trim()}" (#${code}). Capienza: ${cap} | Ticket: €${price}.`,
        syncSummary: `Stanza #${code} creata`,
        createdAtMs: now
      });
      setRoomCode(code);
      setShowOwnerConsole(false);
    } catch {
      setLobbyError("Impossibile creare la stanza.");
    } finally {
      setIsEnteringRoom(false);
    }
  };

  const handleJoinRoom = async (e, directCode = null) => {
    if (e) e.preventDefault();
    if (!user) return;
    if (!memberName.trim()) {
      setLobbyError("Inserisci il tuo nome e ruolo.");
      return;
    }
    const cleanCode = (directCode || joinCodeInput).replace('#', '').toUpperCase().trim();
    if (cleanCode.length < 4) {
      setLobbyError("Inserisci un codice stanza valido.");
      return;
    }
    setIsEnteringRoom(true);
    setLobbyError('');
    try {
      const roomRef = doc(db, 'artifacts', appId, 'public', 'data', 'rooms', `room_${cleanCode}`);
      const snap = await getDoc(roomRef);
      if (!snap.exists()) {
        setLobbyError(`Stanza #${cleanCode} non trovata.`);
        setIsEnteringRoom(false);
        return;
      }
      const data = snap.data();
      await updateDoc(roomRef, {
        members: [
          ...(data.members || []).filter(m => m.uid !== user.uid),
          { uid: user.uid, name: memberName.trim(), email: accountSession?.email || '', joinedAt: Date.now() }
        ]
      });
      await addDoc(collection(db, 'artifacts', appId, 'public', 'data', `room_${cleanCode}_logs`), {
        actor: memberName.trim(),
        action: "è entrato nella stanza",
        createdAtMs: Date.now()
      });
      await incrementPlatformMetric('totalRoomEnters');
      setRoomCode(cleanCode);
      setShowOwnerConsole(false);
    } catch {
      setLobbyError("Errore durante l'accesso alla stanza.");
    } finally {
      setIsEnteringRoom(false);
    }
  };

  const handleLeaveRoom = () => {
    setRoomCode('');
    setRoomData(null);
    setMessages([]);
    setRisks([]);
    setRegistrationForms([]);
    setRegistrations([]);
    setIgPosts([]);
    setPrivateEncryptedMsgs([]);
    setCommAdvice(null);
  };

  const handleCopyCode = () => {
    if (!roomCode || typeof navigator === 'undefined') return;
    navigator.clipboard?.writeText(roomCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const metrics = useMemo(() => {
    if (!roomData) {
      return {
        totalCosts: 0, presaleCount: 0, presaleRevenue: 0, doorCount: 0, doorRevenue: 0,
        totalPaidTickets: 0, totalRevenue: 0, freeEntries: 0, totalPeople: 0,
        capacity: 100, basePrice: 15, bepTickets: 0, remainingForBep: 0,
        bepProgressPct: 0, netProfit: 0, daysUntilEvent: 7
      };
    }
    const totalCosts = (roomData.costs || []).reduce((s, c) => s + (Number(c.amount) || 0), 0);
    const presaleCount = Number(roomData.presaleCount) || 0;
    const presaleRevenue = Number(roomData.presaleRevenue) || 0;
    const doorCount = Number(roomData.doorCount) || 0;
    const doorRevenue = Number(roomData.doorRevenue) || 0;
    const totalPaidTickets = presaleCount + doorCount;
    const totalRevenue = presaleRevenue + doorRevenue;
    const freeEntries = Number(roomData.freeEntries) || 0;
    const totalPeople = totalPaidTickets + freeEntries;
    const capacity = Math.max(1, Number(roomData.capacity) || 100);
    const basePrice = Math.max(0, Number(roomData.baseTicketPrice) || 15);
    const effectivePrice = totalPaidTickets > 0 ? totalRevenue / totalPaidTickets : basePrice;
    const bepTickets = effectivePrice > 0 ? Math.ceil(totalCosts / effectivePrice) : 0;
    const remainingForBep = Math.max(0, bepTickets - totalPaidTickets);
    const bepProgressPct = totalCosts <= 0
      ? 100
      : Math.min(100, Math.max(0, Math.round((totalRevenue / totalCosts) * 100)));
    const netProfit = totalRevenue - totalCosts;
    const daysUntilEvent = roomData.daysUntilEvent !== undefined ? Number(roomData.daysUntilEvent) : 7;

    return {
      totalCosts, presaleCount, presaleRevenue, doorCount, doorRevenue,
      totalPaidTickets, totalRevenue, freeEntries, totalPeople, capacity,
      basePrice, bepTickets, remainingForBep, bepProgressPct, netProfit, daysUntilEvent
    };
  }, [roomData]);

  const salesUrgencyAlert = useMemo(() => {
    if (!roomData) return null;
    const { daysUntilEvent, bepProgressPct, remainingForBep, totalCosts } = metrics;
    if (totalCosts > 0 && bepProgressPct < 100 && daysUntilEvent <= 7) {
      const severity = daysUntilEvent <= 3 || bepProgressPct < 40 ? 'CRITICAL' : 'WARNING';
      return {
        severity,
        title: severity === 'CRITICAL'
          ? `ALLERTA ROSSA VENDITE: mancano ${daysUntilEvent}g e sei al ${bepProgressPct}% del Break-Even`
          : `ATTENZIONE RITMO VENDITE: mancano ${daysUntilEvent}g e copri il ${bepProgressPct}% dei costi`,
        detail: `Servono ancora ${remainingForBep} ingressi paganti per coprire €${totalCosts.toLocaleString('it-IT')}.`
      };
    }
    return null;
  }, [roomData, metrics]);

  const handleUpdateDaysLeft = async (delta) => {
    if (!user || !roomCode || !roomData) return;
    const next = Math.max(0, (Number(roomData.daysUntilEvent) || 0) + delta);
    await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'rooms', `room_${roomCode}`), {
      daysUntilEvent: next
    });
  };

  const handleQuickAddCost = async (e) => {
    e.preventDefault();
    if (!user || !roomCode || !roomData) return;
    const amt = parseFloat(quickCostAmount);
    if (!quickCostLabel.trim() || Number.isNaN(amt) || amt <= 0) return;
    await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'rooms', `room_${roomCode}`), {
      costs: [...(roomData.costs || []), { id: `${Date.now()}`, label: quickCostLabel.trim(), amount: amt, addedBy: memberName }]
    });
    setQuickCostLabel('');
    setQuickCostAmount('');
  };

  const handleQuickSaleOrFree = async (type) => {
    if (!user || !roomCode || !roomData) return;
    const price = Number(roomData.baseTicketPrice) || 15;
    const roomRef = doc(db, 'artifacts', appId, 'public', 'data', 'rooms', `room_${roomCode}`);
    if (type === 'presale') {
      await updateDoc(roomRef, {
        presaleCount: (Number(roomData.presaleCount) || 0) + 1,
        presaleRevenue: (Number(roomData.presaleRevenue) || 0) + price
      });
    } else if (type === 'door') {
      await updateDoc(roomRef, {
        doorCount: (Number(roomData.doorCount) || 0) + 1,
        doorRevenue: (Number(roomData.doorRevenue) || 0) + price
      });
    } else if (type === 'free') {
      await updateDoc(roomRef, { freeEntries: (Number(roomData.freeEntries) || 0) + 1 });
    }
  };

  const handleAddRisk = async (e) => {
    e.preventDefault();
    if (!user || !roomCode || !quickRiskText.trim()) return;
    await addDoc(collection(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_risks`), {
      description: quickRiskText.trim(),
      priority: quickRiskPriority,
      status: 'APERTA',
      createdBy: memberName,
      createdAtMs: Date.now()
    });
    setQuickRiskText('');
  };

  const handleToggleRiskStatus = async (risk) => {
    if (!user || !roomCode) return;
    await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_risks`, risk.id), {
      status: risk.status === 'RISOLTA' ? 'APERTA' : 'RISOLTA'
    });
  };

  const handleCreateRegistrationForm = async (e) => {
    e.preventDefault();
    if (!user || !roomCode) return;
    const title = formTitle.trim() || (formCategory === 'TAVOLO' ? 'Prenotazione Tavolo VIP' : formCategory === 'OMAGGIO' ? 'Lista Omaggio' : 'Lista Pista');
    const unitPrice = formIsFreeEntry ? 0 : Math.max(0, parseFloat(formPrice) || 0);
    const created = await addDoc(collection(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_forms`), {
      title,
      category: formCategory,
      price: unitPrice,
      isFreeEntry: formIsFreeEntry,
      customFieldLabel: formCustomFieldLabel.trim() || 'Note / PR',
      createdBy: memberName,
      createdAtMs: Date.now()
    });
    setActiveFillFormId(created.id);
    setFormTitle('');
  };

  const handleSubmitGuestRegistration = async (e) => {
    e.preventDefault();
    if (!user || !roomCode || !activeFillFormId || !guestNameInput.trim()) return;
    const targetForm = registrationForms.find(f => f.id === activeFillFormId);
    if (!targetForm) return;
    const partySize = Math.max(1, parseInt(guestPartySizeInput, 10) || 1);
    const totalQuote = targetForm.isFreeEntry ? 0 : (Number(targetForm.price) || 0) * partySize;

    await addDoc(collection(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_registrations`), {
      formId: targetForm.id,
      formTitle: targetForm.title,
      category: targetForm.category,
      isFreeEntry: Boolean(targetForm.isFreeEntry),
      guestName: guestNameInput.trim(),
      guestPhone: guestPhoneInput.trim(),
      partySize,
      customValue: guestCustomValueInput.trim(),
      totalQuote,
      checkedIn: false,
      createdAtMs: Date.now()
    });
    setGuestNameInput('');
    setGuestPhoneInput('');
    setGuestPartySizeInput('1');
    setGuestCustomValueInput('');
  };

  const handleCheckInRegistration = async (reg) => {
    if (!user || !roomCode || !roomData || reg.checkedIn) return;
    await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_registrations`, reg.id), {
      checkedIn: true,
      checkedInAtMs: Date.now()
    });
    const pax = Number(reg.partySize) || 1;
    const roomRef = doc(db, 'artifacts', appId, 'public', 'data', 'rooms', `room_${roomCode}`);
    if (reg.isFreeEntry || reg.category === 'OMAGGIO') {
      await updateDoc(roomRef, { freeEntries: (Number(roomData.freeEntries) || 0) + pax });
    } else {
      await updateDoc(roomRef, {
        doorCount: (Number(roomData.doorCount) || 0) + pax,
        doorRevenue: (Number(roomData.doorRevenue) || 0) + (Number(reg.totalQuote) || 0)
      });
    }
  };

  const handleCopyGoogleFormSchema = (form) => {
    if (typeof navigator === 'undefined') return;
    const schemaText = [
      `MODULO: ${form.title} (${form.category})`,
      `Quota: ${form.isFreeEntry ? 'OMAGGIO (€0)' : `€${form.price}`}`,
      `Campi: Nome e Cognome, Telefono, N° persone, ${form.customFieldLabel || 'Tavolo / PR'}`
    ].join('\n');
    navigator.clipboard?.writeText(schemaText);
    setCopiedFormSchemaId(form.id);
    setTimeout(() => setCopiedFormSchemaId(''), 2000);
  };

  const handleSaveInstagramProfile = async (e) => {
    e.preventDefault();
    if (!user || !roomCode) return;
    await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'rooms', `room_${roomCode}`), {
      instagramHandle: igHandleInput.trim().replace(/^@/, ''),
      instagramFollowers: Math.max(0, parseInt(igFollowersInput, 10) || 0)
    });
  };

  const handleAddIgContent = async (e) => {
    e.preventDefault();
    if (!user || !roomCode || !igPostTitle.trim()) return;
    await addDoc(collection(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_ig_posts`), {
      type: igPostType,
      title: igPostTitle.trim(),
      views: Math.max(0, parseInt(igPostViews, 10) || 0),
      likes: Math.max(0, parseInt(igPostLikes, 10) || 0),
      replies: 0,
      createdAtMs: Date.now()
    });
    setIgPostTitle('');
    setIgPostViews('');
    setIgPostLikes('');
  };

  const handleGenerateCommunicationPlan = async () => {
    if (!roomData || isGeneratingCommAdvice) return;
    setIsGeneratingCommAdvice(true);
    const res = await processAICommand(
      "Crea un piano comunicativo pratico con hook per Storie/Reel e call-to-action per aumentare prevendite e ingressi.",
      memberName,
      roomData,
      risks,
      { posts: igPosts }
    );
    setCommAdvice(res.reply);
    setIsGeneratingCommAdvice(false);
  };

  const handleSendChatMessage = async (e) => {
    e.preventDefault();
    if (!user || !roomCode || !roomData || !chatInput.trim() || isAiThinking) return;
    const text = chatInput.trim();
    setChatInput('');
    setIsAiThinking(true);
    try {
      const msgsRef = collection(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_messages`);
      await addDoc(msgsRef, {
        senderType: 'user',
        senderName: memberName,
        text,
        createdAtMs: Date.now()
      });
      const aiRes = await processAICommand(text, memberName, roomData, risks, { posts: igPosts });
      await addDoc(msgsRef, {
        senderType: 'ai',
        senderName: 'EventOps AI (CFO)',
        text: aiRes.reply,
        syncSummary: aiRes.syncSummary || '',
        createdAtMs: Date.now() + 1
      });
    } finally {
      setIsAiThinking(false);
    }
  };

  const handleSendPrivateEncryptedMessage = async (e) => {
    e.preventDefault();
    if (!user || !roomCode || !privateChatInput.trim()) return;
    const plain = privateChatInput.trim();
    setPrivateChatInput('');
    const encrypted = await encryptPrivateMessage(plain, roomCode, e2eePassphrase);
    await addDoc(collection(db, 'artifacts', appId, 'public', 'data', `room_${roomCode}_private_chat`), {
      senderName: memberName,
      encrypted,
      createdAtMs: Date.now()
    });
  };

  const filteredRegistrations = useMemo(() => {
    if (selectedListFilter === 'ALL') return registrations;
    return registrations.filter(r => r.category === selectedListFilter);
  }, [registrations, selectedListFilter]);

  const igTotals = useMemo(() => {
    const views = igPosts.reduce((s, p) => s + (Number(p.views) || 0), 0);
    const likes = igPosts.reduce((s, p) => s + (Number(p.likes) || 0), 0);
    const replies = igPosts.reduce((s, p) => s + (Number(p.replies) || 0), 0);
    const engPct = views > 0 ? (((likes + replies) / views) * 100).toFixed(1) : '0.0';
    return { views, likes, replies, engPct };
  }, [igPosts]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#070b14] text-slate-100 flex items-center justify-center p-4">
        <div className="flex items-center gap-3 text-slate-300 font-mono text-sm">
          <RefreshCw className="w-5 h-5 text-indigo-400 animate-spin" />
          <span>Connessione a EventOps AI...</span>
        </div>
      </div>
    );
  }

  if (!accountSession) {
    return (
      <div className="min-h-screen bg-[#070b14] text-slate-100 flex flex-col justify-between items-center p-4 sm:p-6">
        <div className="w-full max-w-md my-auto">
          <div className="text-center mb-6">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-indigo-500/10 border border-indigo-400/25 text-indigo-300 text-xs font-semibold uppercase mb-3">
              <Shield className="w-3.5 h-3.5 text-emerald-400" />
              Accesso Protetto & PIN Attivazione
            </div>
            <h1 className="text-3xl font-extrabold text-white">EventOps AI</h1>
          </div>

          <div className="bg-[#0f1626] border border-white/10 rounded-3xl p-6 shadow-2xl">
            {authScreenMode !== 'owner_login' && (
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#090d16] rounded-xl border border-[#1f2937] mb-5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => { setAuthScreenMode('login'); setAuthError(''); setAuthSuccess(''); }}
                  className={`py-2 px-2 rounded-lg transition flex items-center justify-center gap-1.5 ${
                    authScreenMode === 'login' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Accedi</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setAuthScreenMode('activate_pin'); setAuthError(''); setAuthSuccess(''); }}
                  className={`py-2 px-2 rounded-lg transition flex items-center justify-center gap-1.5 ${
                    authScreenMode === 'activate_pin' ? 'bg-amber-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Key className="w-3.5 h-3.5" />
                  <span>Attiva PIN</span>
                </button>
              </div>
            )}

            {authError && (
              <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{authError}</span>
              </div>
            )}
            {authSuccess && (
              <div className="mb-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{authSuccess}</span>
              </div>
            )}

            {authScreenMode === 'login' && (
              <form onSubmit={handleEmailPasswordLogin} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-400 mb-1">Email *</label>
                  <input
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="nome@dominio.it"
                    className="w-full bg-[#090d16] border border-[#1f2937] rounded-xl px-3.5 py-2.5 text-sm text-white outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-400 mb-1">Password *</label>
                  <input
                    type="password"
                    required
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="La tua password"
                    className="w-full bg-[#090d16] border border-[#1f2937] rounded-xl px-3.5 py-2.5 text-sm text-white outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isAuthSubmitting}
                  className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-3 px-4 rounded-xl text-sm transition"
                >
                  {isAuthSubmitting ? 'Accesso in corso...' : 'Accedi'}
                </button>
              </form>
            )}

            {authScreenMode === 'activate_pin' && (
              <form onSubmit={handleActivateWithPin} className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    value={authFirstName}
                    onChange={(e) => setAuthFirstName(e.target.value)}
                    placeholder="Nome *"
                    className="bg-[#090d16] border border-[#1f2937] rounded-xl px-3 py-2 text-xs text-white outline-none"
                  />
                  <input
                    type="text"
                    required
                    value={authLastName}
                    onChange={(e) => setAuthLastName(e.target.value)}
                    placeholder="Cognome *"
                    className="bg-[#090d16] border border-[#1f2937] rounded-xl px-3 py-2 text-xs text-white outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="number"
                    min="14"
                    max="120"
                    required
                    value={authAge}
                    onChange={(e) => setAuthAge(e.target.value)}
                    placeholder="Età *"
                    className="bg-[#090d16] border border-[#1f2937] rounded-xl px-3 py-2 text-xs font-mono text-white outline-none"
                  />
                  <input
                    type="date"
                    required
                    value={authBirthDate}
                    onChange={(e) => setAuthBirthDate(e.target.value)}
                    className="bg-[#090d16] border border-[#1f2937] rounded-xl px-3 py-2 text-xs font-mono text-white outline-none"
                  />
                </div>
                <input
                  type="email"
                  required
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  placeholder="Email *"
                  className="w-full bg-[#090d16] border border-[#1f2937] rounded-xl px-3.5 py-2 text-xs text-white outline-none"
                />
                <input
                  type="tel"
                  required
                  value={authPhone}
                  onChange={(e) => setAuthPhone(e.target.value)}
                  placeholder="Telefono *"
                  className="w-full bg-[#090d16] border border-[#1f2937] rounded-xl px-3.5 py-2 text-xs font-mono text-white outline-none"
                />
                <button
                  type="submit"
                  disabled={isAuthSubmitting}
                  className="w-full bg-amber-600 hover:bg-amber-500 text-white font-bold py-3 px-4 rounded-xl text-sm transition"
                >
                  {isAuthSubmitting ? 'Invio richiesta...' : 'Invia Dati & Richiedi PIN'}
                </button>
              </form>
            )}

            {authScreenMode === 'owner_login' && (
              <form onSubmit={handleCreatorAccessLogin} className="space-y-4">
                <input
                  type="password"
                  required
                  value={activationPinInput}
                  onChange={(e) => setActivationPinInput(e.target.value)}
                  placeholder="Inserisci PIN creatore"
                  className="w-full bg-[#090d16] border border-amber-500/40 rounded-xl px-3.5 py-2.5 text-sm font-mono text-amber-300 outline-none"
                />
                <button
                  type="submit"
                  disabled={isAuthSubmitting}
                  className="w-full bg-gradient-to-r from-amber-600 to-orange-600 text-white font-bold py-3 px-4 rounded-xl text-sm transition"
                >
                  Entra con PIN Creatore
                </button>
              </form>
            )}

            <div className="mt-5 pt-4 border-t border-white/10 flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => {
                  setAuthScreenMode(authScreenMode === 'owner_login' ? 'login' : 'owner_login');
                  setActivationPinInput('');
                  setAuthError('');
                }}
                className="text-amber-400 hover:text-amber-300 font-semibold flex items-center gap-1.5"
              >
                <Crown className="w-3.5 h-3.5" />
                <span>{authScreenMode === 'owner_login' ? 'Accesso Utenti' : 'Accesso Creatore'}</span>
              </button>
            </div>
          </div>
        </div>
        <footer className="text-center text-[11px] text-slate-500 pt-4">
          © 2026 {CREATOR_OWNER_NAME}. Tutti i diritti riservati.
        </footer>
      </div>
    );
  }

  if (accountSession.isOwner && showOwnerConsole && !roomCode) {
    return (
      <div className="min-h-screen bg-[#070b14] text-slate-100 p-4 sm:p-6">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0f1626] border border-amber-500/30 rounded-2xl p-4 sm:p-5">
            <div className="flex items-center gap-3">
              <Crown className="w-6 h-6 text-amber-300" />
              <div>
                <h1 className="text-lg sm:text-xl font-extrabold text-white">Console Esclusiva Creatore — {CREATOR_OWNER_NAME}</h1>
                <p className="text-xs text-slate-400">{accountSession.email}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowOwnerConsole(false)}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold"
              >
                Crea / Entra Stanza
              </button>
              <button
                type="button"
                onClick={() => setAccountSession(null)}
                className="px-3 py-2 rounded-xl bg-[#090d16] border border-white/10 text-slate-300 text-xs font-semibold"
              >
                Esci
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-[#0f1626] border border-white/10 rounded-2xl p-4">
              <span className="text-xs text-slate-400 uppercase font-semibold">Visualizzazioni</span>
              <div className="text-2xl font-extrabold font-mono text-cyan-400 mt-1">{platformTelemetry.totalViews || 0}</div>
            </div>
            <div className="bg-[#0f1626] border border-white/10 rounded-2xl p-4">
              <span className="text-xs text-slate-400 uppercase font-semibold">Accessi</span>
              <div className="text-2xl font-extrabold font-mono text-emerald-400 mt-1">{platformTelemetry.totalLogins || 0}</div>
            </div>
            <div className="bg-[#0f1626] border border-white/10 rounded-2xl p-4">
              <span className="text-xs text-slate-400 uppercase font-semibold">Utenti</span>
              <div className="text-2xl font-extrabold font-mono text-indigo-300 mt-1">{allPlatformUsers.length}</div>
            </div>
            <div className="bg-[#0f1626] border border-white/10 rounded-2xl p-4">
              <span className="text-xs text-slate-400 uppercase font-semibold">Stanze</span>
              <div className="text-2xl font-extrabold font-mono text-amber-300 mt-1">{allPlatformRooms.length}</div>
            </div>
          </div>

          <div className="bg-[#0f1626] border border-white/10 rounded-2xl p-5">
            <h2 className="text-sm font-bold uppercase text-amber-300 mb-3">Emetti PIN di Attivazione</h2>
            <form onSubmit={handleOwnerGeneratePin} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="email"
                value={pinTargetEmail}
                onChange={(e) => setPinTargetEmail(e.target.value)}
                placeholder="Email destinatario"
                className="bg-[#090d16] border border-[#1f2937] rounded-xl px-4 py-2.5 text-sm text-white outline-none"
              />
              <input
                type="tel"
                value={pinTargetPhone}
                onChange={(e) => setPinTargetPhone(e.target.value)}
                placeholder="Telefono destinatario"
                className="bg-[#090d16] border border-[#1f2937] rounded-xl px-4 py-2.5 text-sm font-mono text-white outline-none"
              />
              <button type="submit" className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-sm font-bold">
                Genera PIN
              </button>
            </form>
            {generatedPinPreview && (
              <div className="mt-3 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 font-mono">
                Nuovo PIN: <strong>{generatedPinPreview}</strong>
              </div>
            )}
          </div>

          <div className="bg-[#0f1626] border border-amber-500/25 rounded-2xl p-5">
            <h2 className="text-sm font-bold uppercase text-amber-300 mb-3">Richieste PIN ({creatorNotifications.length})</h2>
            <div className="space-y-2.5">
              {creatorNotifications.map((notif) => (
                <div key={notif.id} className="p-3.5 rounded-xl bg-[#090d16] border border-[#1f2937] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold text-white">{notif.fullName} • {notif.email} • {notif.phone}</div>
                    {notif.generatedPin && <div className="text-xs font-mono text-emerald-400 mt-1">PIN: {notif.generatedPin}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    {notif.status !== 'ACCEPTED' && (
                      <button
                        type="button"
                        onClick={() => handleAcceptPinRequest(notif)}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold"
                      >
                        Accetta & Genera PIN
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRejectPinRequest(notif.id)}
                      className="px-3.5 py-2 rounded-xl bg-rose-600/20 text-rose-300 text-xs font-bold"
                    >
                      Rifiuta
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-[#0f1626] border border-white/10 rounded-2xl p-5">
            <h2 className="text-sm font-bold uppercase text-indigo-300 mb-3">Stanze Registrate ({allPlatformRooms.length})</h2>
            <div className="space-y-2">
              {allPlatformRooms.map((rm) => (
                <div key={rm.id} className="p-3 rounded-xl bg-[#090d16] border border-[#1f2937] flex items-center justify-between">
                  <span className="text-sm font-bold text-white">#{rm.code} — {rm.eventName}</span>
                  <button
                    type="button"
                    onClick={() => handleJoinRoom(null, rm.code)}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold"
                  >
                    Entra
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!roomCode || !roomData) {
    return (
      <div className="min-h-screen bg-[#070b14] text-slate-100 flex flex-col justify-between items-center p-4 sm:p-6">
        <div className="w-full max-w-lg flex items-center justify-between gap-2 mb-3">
          <div className="text-xs text-slate-400 truncate">
            Account: <strong className="text-slate-200">{accountSession.email}</strong>
          </div>
          {accountSession.isOwner && (
            <button
              type="button"
              onClick={() => setShowOwnerConsole(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-300 text-xs font-bold"
            >
              <Crown className="w-3.5 h-3.5" />
              <span>Console Creatore</span>
            </button>
          )}
        </div>

        <div className="w-full max-w-lg my-auto">
          <div className="text-center mb-7">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-indigo-500/10 border border-indigo-400/25 text-indigo-300 text-xs font-semibold uppercase mb-4">
              <Zap className="w-3.5 h-3.5 text-emerald-400" />
              EventOps AI • Control Room
            </div>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-white mb-2">Co-Pilota Finanziario Eventi</h1>
          </div>

          <div className="bg-[#0f1626] border border-white/10 rounded-3xl p-6 sm:p-8 shadow-2xl">
            <div className="mb-6">
              <label className="block text-xs font-semibold uppercase text-slate-400 mb-2">Il tuo Nome & Ruolo *</label>
              <input
                type="text"
                value={memberName}
                onChange={(e) => setMemberName(e.target.value)}
                placeholder="Es. Luca - Promoter"
                className="w-full bg-[#090d16] border border-[#1f2937] rounded-xl px-4 py-3 text-white outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 p-1 bg-[#090d16] rounded-xl border border-[#1f2937] mb-6">
              <button
                type="button"
                onClick={() => { setLobbyMode('create'); setLobbyError(''); }}
                className={`py-2.5 px-3 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 ${
                  lobbyMode === 'create' ? 'bg-indigo-600 text-white' : 'text-slate-400'
                }`}
              >
                <Plus className="w-4 h-4" />
                Crea Stanza
              </button>
              <button
                type="button"
                onClick={() => { setLobbyMode('join'); setLobbyError(''); }}
                className={`py-2.5 px-3 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 ${
                  lobbyMode === 'join' ? 'bg-indigo-600 text-white' : 'text-slate-400'
                }`}
              >
                <Users className="w-4 h-4" />
                Entra con Codice
              </button>
            </div>

            {lobbyError && (
              <div className="mb-5 p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-sm">{lobbyError}</div>
            )}

            {lobbyMode === 'create' ? (
              <form onSubmit={handleCreateRoom} className="space-y-4">
                <input
                  type="text"
                  value={newEventName}
                  onChange={(e) => setNewEventName(e.target.value)}
                  placeholder="Nome Evento / Festa *"
                  className="w-full bg-[#090d16] border border-[#1f2937] rounded-xl px-4 py-3 text-white outline-none"
                />
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={newEventLocation}
                    onChange={(e) => setNewEventLocation(e.target.value)}
                    placeholder="Luogo Evento"
                    className="bg-[#090d16] border border-[#1f2937] rounded-xl px-3.5 py-2.5 text-sm text-white outline-none"
                  />
                  <input
                    type="date"
                    value={newEventDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewEventDate(val);
                      if (val) setNewDaysLeft(String(computeDaysUntilDate(val, newDaysLeft)));
                    }}
                    className="bg-[#090d16] border border-[#1f2937] rounded-xl px-3.5 py-2.5 text-sm font-mono text-white outline-none"
                  />
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <input
                    type="number"
                    min="1"
                    value={newCapacity}
                    onChange={(e) => setNewCapacity(e.target.value)}
                    placeholder="Capienza"
                    className="bg-[#090d16] border border-[#1f2937] rounded-xl px-3 py-3 text-white font-mono outline-none"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={newBasePrice}
                    onChange={(e) => setNewBasePrice(e.target.value)}
                    placeholder="Ticket €"
                    className="bg-[#090d16] border border-[#1f2937] rounded-xl px-3 py-3 text-white font-mono outline-none"
                  />
                  <input
                    type="number"
                    min="0"
                    value={newDaysLeft}
                    onChange={(e) => setNewDaysLeft(e.target.value)}
                    placeholder="Giorni"
                    className="bg-[#090d16] border border-[#1f2937] rounded-xl px-3 py-3 text-white font-mono outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isEnteringRoom}
                  className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-3.5 px-4 rounded-xl flex items-center justify-center gap-2"
                >
                  <span>Avvia Control Room</span>
                  <ArrowUpRight className="w-5 h-5" />
                </button>
              </form>
            ) : (
              <form onSubmit={handleJoinRoom} className="space-y-4">
                <input
                  type="text"
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                  placeholder="Codice Stanza (es. X7K9M2)"
                  maxLength={8}
                  className="w-full bg-[#090d16] border border-[#1f2937] rounded-xl px-4 py-3.5 text-white font-mono text-lg tracking-widest uppercase outline-none"
                />
                <button
                  type="submit"
                  disabled={isEnteringRoom}
                  className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-semibold py-3.5 px-4 rounded-xl flex items-center justify-center gap-2"
                >
                  <span>Entra nella Stanza</span>
                  <ArrowUpRight className="w-5 h-5" />
                </button>
              </form>
            )}
          </div>
        </div>

        <footer className="text-center text-[11px] text-slate-500 pt-4">
          © 2026 {CREATOR_OWNER_NAME}. Tutti i diritti riservati.
        </footer>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100 flex flex-col">
      <header className="bg-[#0d1322] border-b border-white/10 px-4 py-3 sticky top-0 z-20">
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Activity className="w-5 h-5 text-indigo-400" />
            <div>
              <h1 className="font-bold text-white text-base sm:text-lg">{roomData.eventName}</h1>
              <p className="text-xs text-slate-400 flex items-center gap-2 flex-wrap">
                {roomData.eventLocation && <span><MapPin className="w-3.5 h-3.5 inline mr-1" />{roomData.eventLocation}</span>}
                {roomData.eventDate && <span><Calendar className="w-3.5 h-3.5 inline mr-1" />{roomData.eventDate}</span>}
                <span>
                  <CalendarClock className="w-3.5 h-3.5 inline mr-1 text-amber-400" />
                  <button type="button" onClick={() => handleUpdateDaysLeft(-1)} className="px-1.5 bg-slate-800 rounded">-</button>
                  <strong className="mx-1 font-mono text-amber-300">{metrics.daysUntilEvent}g</strong>
                  <button type="button" onClick={() => handleUpdateDaysLeft(1)} className="px-1.5 bg-slate-800 rounded">+</button>
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyCode}
              className="flex items-center gap-2 bg-indigo-500/15 border border-indigo-500/40 text-indigo-300 px-3 py-1.5 rounded-xl font-mono text-sm font-bold"
            >
              <span>#{roomCode}</span>
              {copiedCode ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleLeaveRoom}
              className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-red-400 bg-[#070b14] border border-white/10 px-3 py-2 rounded-xl"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Esci</span>
            </button>
          </div>
        </div>
      </header>

      {salesUrgencyAlert && (
        <div className="max-w-[1600px] w-full mx-auto px-4 pt-4">
          <div className="p-3.5 rounded-2xl border bg-amber-500/10 border-amber-500/40 text-amber-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Flame className="w-5 h-5 text-amber-400 shrink-0" />
              <div className="text-xs sm:text-sm font-bold">{salesUrgencyAlert.title} — {salesUrgencyAlert.detail}</div>
            </div>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-[1600px] w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4 p-4">
        <section className="lg:col-span-7 flex flex-col gap-4">
          <div className="grid grid-cols-3 gap-2 bg-[#0d1322] border border-white/10 rounded-2xl p-1.5">
            <button
              type="button"
              onClick={() => setLeftTab('hud')}
              className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 ${
                leftTab === 'hud' ? 'bg-indigo-600 text-white' : 'text-slate-400'
              }`}
            >
              <TrendingUp className="w-4 h-4" />
              <span>Cassa & BEP</span>
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('forms')}
              className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 ${
                leftTab === 'forms' ? 'bg-emerald-600 text-white' : 'text-slate-400'
              }`}
            >
              <ClipboardList className="w-4 h-4" />
              <span>Moduli & Liste ({registrations.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('instagram')}
              className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 ${
                leftTab === 'instagram' ? 'bg-pink-600 text-white' : 'text-slate-400'
              }`}
            >
              <Instagram className="w-4 h-4" />
              <span>Instagram</span>
            </button>
          </div>

          {leftTab === 'hud' && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-[#0d1322] border border-white/10 rounded-2xl p-4">
                  <div className="text-xs text-slate-400 uppercase font-semibold">Incassi</div>
                  <div className="text-2xl font-extrabold text-emerald-400 font-mono mt-1">€{metrics.totalRevenue}</div>
                </div>
                <div className="bg-[#0d1322] border border-white/10 rounded-2xl p-4">
                  <div className="text-xs text-slate-400 uppercase font-semibold">Costi</div>
                  <div className="text-2xl font-extrabold text-rose-400 font-mono mt-1">€{metrics.totalCosts}</div>
                </div>
                <div className="bg-[#0d1322] border border-white/10 rounded-2xl p-4">
                  <div className="text-xs text-slate-400 uppercase font-semibold">Paganti</div>
                  <div className="text-2xl font-extrabold text-white font-mono mt-1">{metrics.totalPaidTickets}</div>
                </div>
                <div className="bg-[#0d1322] border border-white/10 rounded-2xl p-4">
                  <div className="text-xs text-slate-400 uppercase font-semibold">Omaggi</div>
                  <div className="text-2xl font-extrabold text-amber-300 font-mono mt-1">{metrics.freeEntries}</div>
                </div>
              </div>

              <div className="bg-[#0d1322] border border-white/10 rounded-2xl p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold uppercase text-indigo-300">Break-Even ({metrics.bepProgressPct}%)</span>
                  <span className="text-xs font-mono text-slate-400">Mancano {metrics.remainingForBep} ticket</span>
                </div>
                <div className="w-full h-3 bg-[#070b14] rounded-full overflow-hidden">
                  <div className="h-full bg-indigo-500" style={{ width: `${metrics.bepProgressPct}%` }} />
                </div>
                <div className="grid grid-cols-3 gap-2 mt-3">
                  <button type="button" onClick={() => handleQuickSaleOrFree('presale')} className="py-2 rounded-xl bg-indigo-500/15 text-indigo-200 text-xs font-bold">+1 Prevendita</button>
                  <button type="button" onClick={() => handleQuickSaleOrFree('door')} className="py-2 rounded-xl bg-emerald-500/15 text-emerald-200 text-xs font-bold">+1 Porta</button>
                  <button type="button" onClick={() => handleQuickSaleOrFree('free')} className="py-2 rounded-xl bg-amber-500/15 text-amber-200 text-xs font-bold">+1 Omaggio</button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-[#0d1322] border border-white/10 rounded-2xl p-4">
                  <h3 className="text-xs font-bold uppercase text-rose-300 mb-2">Costi</h3>
                  <form onSubmit={handleQuickAddCost} className="flex gap-2 mb-2">
                    <input
                      type="text"
                      value={quickCostLabel}
                      onChange={(e) => setQuickCostLabel(e.target.value)}
                      placeholder="Voce"
                      className="flex-1 bg-[#070b14] border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      value={quickCostAmount}
                      onChange={(e) => setQuickCostAmount(e.target.value)}
                      placeholder="€"
                      className="w-20 bg-[#070b14] border border-white/10 rounded-xl px-2 py-2 text-xs font-mono text-white"
                    />
                    <button type="submit" className="px-3 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold">+</button>
                  </form>
                  <div className="space-y-1 max-h-36 overflow-y-auto">
                    {(roomData.costs || []).map(c => (
                      <div key={c.id} className="flex justify-between text-xs bg-[#070b14] px-3 py-1.5 rounded-lg">
                        <span>{c.label}</span>
                        <span className="font-mono text-rose-300">€{c.amount}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-[#0d1322] border border-white/10 rounded-2xl p-4">
                  <h3 className="text-xs font-bold uppercase text-amber-300 mb-2">Criticità</h3>
                  <form onSubmit={handleAddRisk} className="flex gap-2 mb-2">
                    <input
                      type="text"
                      value={quickRiskText}
                      onChange={(e) => setQuickRiskText(e.target.value)}
                      placeholder="Criticità..."
                      className="flex-1 bg-[#070b14] border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                    />
                    <button type="submit" className="px-3 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold">+</button>
                  </form>
                  <div className="space-y-1 max-h-36 overflow-y-auto">
                    {risks.map(rk => (
                      <div key={rk.id} className="flex justify-between items-center text-xs bg-[#070b14] px-3 py-1.5 rounded-lg">
                        <span className={rk.status === 'RISOLTA' ? 'line-through text-slate-500' : ''}>{rk.description}</span>
                        <button type="button" onClick={() => handleToggleRiskStatus(rk)} className="text-[10px] px-2 py-0.5 rounded bg-slate-800">
                          {rk.status === 'RISOLTA' ? 'Riapri' : 'Chiudi'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}

          {leftTab === 'forms' && (
            <div className="bg-[#0d1322] border border-white/10 rounded-2xl p-4 space-y-4">
              <form onSubmit={handleCreateRegistrationForm} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="Nome modulo / lista"
                  className="bg-[#070b14] border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                />
                <select
                  value={formCategory}
                  onChange={(e) => setFormCategory(e.target.value)}
                  className="bg-[#070b14] border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="LISTA_PISTA">Lista Pista</option>
                  <option value="TAVOLO">Tavolo</option>
                  <option value="OMAGGIO">Omaggio</option>
                </select>
                <button type="submit" className="bg-emerald-600 text-white font-bold py-2 px-3 rounded-xl text-xs">
                  Crea Modulo
                </button>
              </form>

              {registrationForms.length > 0 && (
                <form onSubmit={handleSubmitGuestRegistration} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={activeFillFormId}
                    onChange={(e) => setActiveFillFormId(e.target.value)}
                    className="bg-[#070b14] border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                  >
                    {registrationForms.map(f => <option key={f.id} value={f.id}>{f.title}</option>)}
                  </select>
                  <input
                    type="text"
                    required
                    value={guestNameInput}
                    onChange={(e) => setGuestNameInput(e.target.value)}
                    placeholder="Nome ospite *"
                    className="bg-[#070b14] border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                  />
                  <button type="submit" className="bg-indigo-600 text-white font-bold py-2 px-3 rounded-xl text-xs">
                    Aggiungi Ospite
                  </button>
                </form>
              )}

              <div className="space-y-1.5">
                {registrations.map(reg => (
                  <div key={reg.id} className="flex items-center justify-between bg-[#070b14] px-3 py-2 rounded-xl text-xs">
                    <span><strong>{reg.guestName}</strong> ({reg.formTitle})</span>
                    <button
                      type="button"
                      disabled={reg.checkedIn}
                      onClick={() => handleCheckInRegistration(reg)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 disabled:bg-slate-800 text-white font-bold"
                    >
                      {reg.checkedIn ? 'Entrato' : 'Check-in'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {leftTab === 'instagram' && (
            <div className="bg-[#0d1322] border border-white/10 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-pink-300">Instagram & Comunicazione</span>
                <button
                  type="button"
                  onClick={handleGenerateCommunicationPlan}
                  className="px-3 py-1.5 rounded-xl bg-pink-600 text-white text-xs font-bold"
                >
                  Consigli AI
                </button>
              </div>
              <form onSubmit={handleAddIgContent} className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <select
                  value={igPostType}
                  onChange={(e) => setIgPostType(e.target.value)}
                  className="bg-[#070b14] border border-white/10 rounded-xl px-2 py-2 text-xs text-white"
                >
                  <option value="STORIA">Storia</option>
                  <option value="POST">Post</option>
                  <option value="REEL">Reel</option>
                </select>
                <input
                  type="text"
                  required
                  value={igPostTitle}
                  onChange={(e) => setIgPostTitle(e.target.value)}
                  placeholder="Titolo contenuto"
                  className="bg-[#070b14] border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                />
                <input
                  type="number"
                  value={igPostViews}
                  onChange={(e) => setIgPostViews(e.target.value)}
                  placeholder="Views"
                  className="bg-[#070b14] border border-white/10 rounded-xl px-2 py-2 text-xs font-mono text-white"
                />
                <button type="submit" className="bg-indigo-600 text-white font-bold py-2 px-3 rounded-xl text-xs">
                  + Aggiungi
                </button>
              </form>
              {commAdvice && (
                <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-400/30 text-xs whitespace-pre-wrap">
                  {commAdvice}
                </div>
              )}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 bg-[#0d1322] border border-white/10 rounded-2xl flex flex-col h-[620px] overflow-hidden">
          <div className="p-2 bg-[#090d16] border-b border-white/10 grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setRightTab('ai')}
              className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 ${
                rightTab === 'ai' ? 'bg-indigo-600 text-white' : 'text-slate-400'
              }`}
            >
              <Bot className="w-4 h-4" />
              <span>Co-Pilota AI</span>
            </button>
            <button
              type="button"
              onClick={() => setRightTab('private_chat')}
              className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 ${
                rightTab === 'private_chat' ? 'bg-emerald-600 text-white' : 'text-slate-400'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Chat E2EE</span>
            </button>
          </div>

          {rightTab === 'ai' ? (
            <>
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {messages.map(msg => (
                  <div key={msg.id} className="rounded-2xl p-3 text-xs sm:text-sm bg-[#070b14] border border-white/10">
                    <div className="text-[11px] font-bold text-indigo-300 mb-1">{msg.senderName}</div>
                    <p className="whitespace-pre-wrap">{msg.text}</p>
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>
              <form onSubmit={handleSendChatMessage} className="p-3 bg-[#090d16] border-t border-white/10 flex gap-2">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Chiedi analisi o aggiornamenti..."
                  className="flex-1 bg-[#0d1322] border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                />
                <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white">
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="px-3 py-2 bg-[#070b14] border-b border-white/10 flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 text-emerald-400" />
                <input
                  type="password"
                  value={e2eePassphrase}
                  onChange={(e) => setE2eePassphrase(e.target.value)}
                  placeholder="Passphrase extra stanza (opzionale)"
                  className="flex-1 bg-transparent text-xs text-white outline-none"
                />
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                {privateEncryptedMsgs.map(item => (
                  <div key={item.id} className="rounded-xl p-3 bg-[#070b14] border border-emerald-500/20 text-xs">
                    <div className="text-[11px] text-emerald-400 font-semibold mb-1">{item.senderName}</div>
                    <p>{decryptedPrivateMap[item.id] || 'Decifratura...'}</p>
                  </div>
                ))}
                <div ref={privateChatEndRef} />
              </div>
              <form onSubmit={handleSendPrivateEncryptedMessage} className="p-3 bg-[#090d16] border-t border-white/10 flex gap-2">
                <input
                  type="text"
                  value={privateChatInput}
                  onChange={(e) => setPrivateChatInput(e.target.value)}
                  placeholder="Messaggio cifrato al team..."
                  className="flex-1 bg-[#0d1322] border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                />
                <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-600 text-white">
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </>
          )}
        </section>
      </main>

      <footer className="text-center text-[11px] text-slate-500 py-3 border-t border-white/5">
        © 2026 {CREATOR_OWNER_NAME}. Tutti i diritti riservati.
      </footer>
    </div>
  );
}
