"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ProfilePanel } from "@/components/profile-panel";
import {
  getChatViewState,
  getToolActivity,
  isChatBusy,
  parseCartView,
  type CartView,
  type OrderPreviewView,
  type ToolActivity,
} from "@/lib/chat-view";
import { formatToolTraceDetails, summarizeToolCall, toolTraceState } from "@/lib/tool-trace";
import { preferenceMemorySchema, type PreferenceMemoryView } from "@/lib/preference-memory";
import { approvalInputAction, hasBrowserSpeechRecognition, textForSpeech, transcriptFromSpeech, voiceApprovalGuidance } from "@/lib/voice";
import { isHinglish } from "@/server/hinglish";
import { isDevanagariText } from "@/lib/hindi-text";
import { startOrderTracking } from "@/lib/order-tracking";
import { mergeVisibleChatMessages } from "@/lib/chat-message-merge";
import {
  parseChatHistory,
  parseChatList,
  parseChatSummary,
  parseOrderList,
  type ChatSummary,
  type OrderListEntry,
  type PersistedChatMessage,
} from "@/lib/workspace-data";

const money = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<{ 0?: { transcript?: string }; isFinal?: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

function speechRecognitionConstructor(): BrowserSpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const speechWindow = window as Window & {
    SpeechRecognition?: BrowserSpeechRecognitionConstructor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  };
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

function errorMessage(value: unknown, fallback: string): string {
  return typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "string"
    ? value.error
    : fallback;
}

function safeInlineMarkdown(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={index}>{part.slice(1, -1)}</code>;
    }
    return <span key={index}>{part}</span>;
  });
}

function AssistantMarkdown({ text }: { text: string }) {
  const blocks = text.split(/\n\s*\n/);
  return <div className="chat-markdown">{blocks.map((block, index) => {
    const lines = block.split("\n").filter(Boolean);
    if (lines.length > 1 && lines.every((line) => /^\s*[-*]\s+/.test(line))) {
      return <ul key={index}>{lines.map((line, lineIndex) =>
        <li key={lineIndex}>{safeInlineMarkdown(line.replace(/^\s*[-*]\s+/, ""))}</li>,
      )}</ul>;
    }
    if (lines.length > 1 && lines.every((line) => /^\s*\d+[.)]\s+/.test(line))) {
      return <ol key={index}>{lines.map((line, lineIndex) =>
        <li key={lineIndex}>{safeInlineMarkdown(line.replace(/^\s*\d+[.)]\s+/, ""))}</li>,
      )}</ol>;
    }
    if (lines.length > 1 && lines.every((line) => line.trim().startsWith("|")) && lines[1]?.includes("---")) {
      const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
      const headers = cells(lines[0]);
      return <div className="chat-table-scroll" key={index}><table>
        <thead><tr>{headers.map((cell, cellIndex) => <th key={cellIndex}>{safeInlineMarkdown(cell)}</th>)}</tr></thead>
        <tbody>{lines.slice(2).map((line, rowIndex) => <tr key={rowIndex}>
          {cells(line).map((cell, cellIndex) => <td key={cellIndex}>{safeInlineMarkdown(cell)}</td>)}
        </tr>)}</tbody>
      </table></div>;
    }
    const heading = lines.length === 1 ? lines[0].match(/^(#{1,3})\s+(.*)$/) : null;
    if (heading) {
      const content = safeInlineMarkdown(heading[2]);
      if (heading[1].length === 1) return <h2 key={index}>{content}</h2>;
      if (heading[1].length === 2) return <h3 key={index}>{content}</h3>;
      return <h4 key={index}>{content}</h4>;
    }
    return <p key={index}>{lines.map((line, lineIndex) => <span key={lineIndex}>
      {lineIndex > 0 && <br />}{safeInlineMarkdown(line)}
    </span>)}</p>;
  })}</div>;
}

function uiMessagesForHistory(messages: PersistedChatMessage[]): UIMessage[] {
  return messages.map((message): UIMessage => ({
    id: message.id,
    role: message.role,
    parts: [
      ...(message.content ? [{ type: "text" as const, text: message.content }] : []),
      ...message.toolActivity.filter((activity) => activity.name !== "dish_choices").map((activity) => ({
        type: "dynamic-tool" as const,
        toolName: activity.name,
        toolCallId: activity.callId,
        state: "output-available" as const,
        input: activity.input,
        output: activity.output,
      })),
    ],
  }));
}

function ToolTrace({ activity }: { activity: ToolActivity }) {
  const state = toolTraceState(activity.state, activity.output, activity.error);
  return (
    <details className="tool-trace" open={state === "Failed"}>
      <summary>
        <span className="tool-trace-label">{summarizeToolCall(activity)}</span>
        <span className={`tool-status tool-status-${state.toLocaleLowerCase()}`}>
          {state}
        </span>
      </summary>
      <pre className="tool-input">{formatToolTraceDetails(activity.input, activity.output ?? activity.error)}</pre>
    </details>
  );
}

function CartPanel({
  cart,
  loading,
  error,
}: {
  cart: CartView | null;
  loading: boolean;
  error: string;
}) {
  return (
    <section aria-labelledby="cart-title" className="side-card scroll-panel">
      <div className="panel-heading">
        <h2 id="cart-title">Your cart</h2>
        <span className="cart-count">
          {cart?.items.reduce((count, item) => count + item.quantity, 0) ?? 0}
        </span>
      </div>
      {loading && <p role="status">Loading your cart...</p>}
      {!loading && error && <p className="form-error" role="alert">{error}</p>}
      {!loading && !error && !cart && <p>Your cart is not available yet.</p>}
      {!loading && !error && cart && cart.items.length === 0 && (
        <p className="muted-copy">Your cart is empty.</p>
      )}
      {!loading && !error && cart && cart.items.length > 0 && (
        <>
          <ul className="cart-items">
            {cart.items.map((item) => (
              <li key={item.dishId}>
                <span>
                  <strong>{item.name}</strong>
                  <small>{item.quantity} × {money.format(item.unitPrice)}</small>
                </span>
                <span>{money.format(item.subtotal)}</span>
              </li>
            ))}
          </ul>
          <div className="cart-total">
            <span>Total</span>
            <strong>{money.format(cart.total)}</strong>
          </div>
        </>
      )}
    </section>
  );
}

function OrderPreview({
  preview,
  disabled,
  secondApprovalPending,
  highlighted,
  cardRef,
  approveButtonRef,
  onApprove,
}: {
  preview: OrderPreviewView;
  disabled: boolean;
  secondApprovalPending: boolean;
  highlighted: boolean;
  cardRef: { current: HTMLElement | null };
  approveButtonRef: { current: HTMLButtonElement | null };
  onApprove: () => void;
}) {
  const expiry = new Date(preview.expiresAt);
  const expiryText = Number.isNaN(expiry.getTime())
    ? preview.expiresAt
    : expiry.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

  return (
    <section aria-labelledby="preview-title" className="order-preview" ref={cardRef}>
      <div className="preview-heading">
        <div>
          <p className="eyebrow">Review before ordering</p>
          <h2 id="preview-title">Order preview</h2>
        </div>
        <span className="preview-expiry">Valid until {expiryText}</span>
      </div>
      <ul className="preview-items">
        {preview.items.map((item) => (
          <li key={item.dishId}>
            <span>{item.name} <small>× {item.quantity}</small></span>
            <span>{money.format(item.subtotal)}</span>
          </li>
        ))}
      </ul>
      <div className="preview-total">
        <span>Total</span>
        <strong>{money.format(preview.total)}</strong>
      </div>
      {preview.exceedsProfileBudget && preview.profileBudget !== null && (
        <p className="preview-note" role="status">
          This order exceeds your default budget of {money.format(preview.profileBudget)}.
          Would you like to continue?
        </p>
      )}
      <p className="preview-note">Estimated delivery: {preview.etaMinutes} minutes</p>
      {preview.requiresHighValueConfirmation && (
        <p className="preview-note">
          {secondApprovalPending
            ? "First approval recorded. Click once more to place this order."
            : "Orders above ₹2,000 need a second click."}
        </p>
      )}
      <button
        className={highlighted ? "voice-approval-highlight" : undefined}
        disabled={disabled}
        onClick={onApprove}
        ref={approveButtonRef}
        type="button"
      >
        {disabled ? "Placing order..." : "Yes, place order"}
      </button>
      <p className="preview-note">
        The server verifies your approval, cart, and confirmation before placing the order.
      </p>
    </section>
  );
}

function ChatConversation({
  chat,
  onChatActivity,
  onOrderPlaced,
  onCartChange,
  onOpenHistory,
  onOpenAccount,
  onRefreshChats,
  memory,
}: {
  chat: ChatSummary;
  onChatActivity: (chatId: string, text: string) => void;
  onOrderPlaced: () => void;
  onCartChange: (cart: CartView) => void;
  onOpenHistory: () => void;
  onOpenAccount: () => void;
  onRefreshChats: () => Promise<void>;
  memory: PreferenceMemoryView | null;
}) {
  const transport = useMemo(() => new DefaultChatTransport({
    api: "/api/chat",
    prepareSendMessagesRequest: ({ messages }) => {
      const latest = messages.at(-1);
      const text = latest?.parts
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n") ?? "";
      return { body: { chatId: chat.id, text } };
    },
  }), [chat.id]);
  const {
    messages,
    sendMessage,
    setMessages,
    status,
    error,
    clearError,
  } = useChat({ transport });
  const [input, setInput] = useState("");
  const [speechRecognitionAvailable, setSpeechRecognitionAvailable] = useState(false);
  const [voiceLanguage, setVoiceLanguage] = useState<"en-IN" | "hi-IN">("en-IN");
  const [voiceStatus, setVoiceStatus] = useState<"idle" | "listening" | "processing" | "error">("idle");
  const [voiceError, setVoiceError] = useState("");
  const [voiceDraft, setVoiceDraft] = useState(false);
  const [voiceNeedsCart, setVoiceNeedsCart] = useState(false);
  const [highlightApprovalButton, setHighlightApprovalButton] = useState(false);
  const [readRepliesAloud, setReadRepliesAloud] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const [placingOrder, setPlacingOrder] = useState(false);
  const [secondApprovalPending, setSecondApprovalPending] = useState(false);
  const [approvalError, setApprovalError] = useState("");
  const [approvalNotice, setApprovalNotice] = useState("");
  const [dismissedPreviewId, setDismissedPreviewId] = useState<string | null>(null);
  const [placedOrder, setPlacedOrder] = useState<{ id: string; status: string } | null>(null);
  const [trackingOrders, setTrackingOrders] = useState<Array<{ id: string; status: OrderListEntry["status"]; etaMinutes: number }>>([]);
  const scrollRef = useRef<HTMLElement>(null);
  const wasBusy = useRef(false);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const recognitionHeardSpeech = useRef(false);
  const voiceTurnWasBusy = useRef(false);
  const lastSpokenAssistantId = useRef<string | null>(null);
  const previewCardRef = useRef<HTMLElement | null>(null);
  const approveButtonRef = useRef<HTMLButtonElement | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewState = useMemo(() => getChatViewState(messages), [messages]);
  const retryText = [...messages].reverse().find((message) => message.role === "user")?.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n") ?? "";
  const latestAssistantText = [...messages].reverse().find((message) => message.role === "assistant")?.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n") ?? "";
  const retryableTimeoutReply = /(?:turn reached its time limit|could not finish its reply|api is waking up)/i.test(latestAssistantText);
  const visiblePreview = viewState.preview &&
    viewState.preview.confirmationId !== dismissedPreviewId &&
    !placedOrder
    ? viewState.preview
    : null;
  const isBusy = isChatBusy(status);

  useEffect(() => {
    setSpeechRecognitionAvailable(hasBrowserSpeechRecognition(
      typeof window === "undefined" ? undefined : window as Window & {
        SpeechRecognition?: unknown;
        webkitSpeechRecognition?: unknown;
      },
    ));
    return () => {
      recognitionRef.current?.stop();
      if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, []);

  useEffect(() => () => {
    if (highlightTimer.current !== null) clearTimeout(highlightTimer.current);
  }, []);

  useEffect(() => {
    if (voiceStatus !== "processing") return;
    if (isBusy) voiceTurnWasBusy.current = true;
    else if (voiceTurnWasBusy.current) {
      voiceTurnWasBusy.current = false;
      setVoiceStatus("idle");
    } else if (error) {
      setVoiceStatus("error");
      setVoiceError("Genie could not process that message. Please try again or type it.");
    }
  }, [error, isBusy, voiceStatus]);

  useEffect(() => {
    const latestAssistant = [...messages].reverse().find((message) => message.role === "assistant");
    if (!latestAssistant) return;
    if (!readRepliesAloud) {
      lastSpokenAssistantId.current = latestAssistant.id;
      return;
    }
    if (status !== "ready" || lastSpokenAssistantId.current === latestAssistant.id) return;
    lastSpokenAssistantId.current = latestAssistant.id;
    if (!("speechSynthesis" in window)) return;
    const reply = latestAssistant.parts
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    const spoken = textForSpeech(reply);
    if (!spoken) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(spoken);
    utterance.lang = voiceLanguage;
    utterance.onstart = () => setIsSpeaking(true);
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => {
      setIsSpeaking(false);
      setVoiceStatus("error");
      setVoiceError("Could not read that reply aloud.");
    };
    window.speechSynthesis.speak(utterance);
  }, [messages, readRepliesAloud, status, voiceLanguage]);

  function toggleListening(): void {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }
    const Recognition = speechRecognitionConstructor();
    if (!Recognition) {
      setSpeechRecognitionAvailable(false);
      return;
    }
    const recognition = new Recognition();
    recognition.lang = voiceLanguage;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognitionHeardSpeech.current = false;
    recognition.onstart = () => {
      setVoiceError("");
      setVoiceStatus("listening");
      setVoiceDraft(true);
    };
    recognition.onresult = (event) => {
      const transcript = transcriptFromSpeech(event);
      if (!transcript) return;
      recognitionHeardSpeech.current = true;
      setInput(transcript);
      setVoiceDraft(true);
      setVoiceError("");
    };
    recognition.onerror = (event) => {
      recognitionRef.current = null;
      setVoiceStatus("error");
      setVoiceError(event.error === "not-allowed" || event.error === "service-not-allowed"
        ? "Microphone permission was denied. Allow microphone access or type your request."
        : event.error === "no-speech"
          ? "No speech was heard. Try again or type your request."
          : "Speech recognition failed. Try again or type your request.");
    };
    recognition.onend = () => {
      recognitionRef.current = null;
      if (!recognitionHeardSpeech.current) {
        setVoiceStatus("error");
        setVoiceError("No speech was heard. Try again or type your request.");
      } else {
        setVoiceStatus("idle");
      }
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setVoiceStatus("error");
      setVoiceError("Microphone could not start. Check permission or type your request.");
    }
  }

  function stopSpeaking(): void {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setIsSpeaking(false);
  }

  function speakText(text: string): void {
    if (!readRepliesAloud || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const safeText = textForSpeech(text);
    if (!safeText) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(safeText);
    utterance.lang = voiceLanguage;
    utterance.onstart = () => setIsSpeaking(true);
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => {
      setIsSpeaking(false);
      setVoiceStatus("error");
      setVoiceError("Could not read that reply aloud.");
    };
    window.speechSynthesis.speak(utterance);
  }

  function handleSpokenApproval(transcript: string): void {
    const guidance = voiceApprovalGuidance(
      transcript,
      visiblePreview?.total ?? null,
      isDevanagariText(transcript) ? "hindi" : isHinglish(transcript) ? "hinglish" : "english",
    );
    if (!guidance) return;
    setApprovalError("");
    setApprovalNotice(guidance.displayText);
    setVoiceNeedsCart(guidance.needsCartOffer);
    setVoiceStatus("idle");
    setVoiceError("");
    if (visiblePreview) {
      setHighlightApprovalButton(true);
      if (highlightTimer.current !== null) clearTimeout(highlightTimer.current);
      highlightTimer.current = setTimeout(() => setHighlightApprovalButton(false), 3500);
      window.requestAnimationFrame(() => {
        previewCardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        approveButtonRef.current?.focus({ preventScroll: true });
      });
    }
    speakText(guidance.spokenText);
  }

  useEffect(() => {
    let active = true;
    void fetch("/api/orders", { cache: "no-store" }).then(async (response) => {
      const result: unknown = await response.json();
      const orders = response.ok ? parseOrderList(result) : null;
      if (active && orders) {
        setTrackingOrders(orders.filter((order) => order.status !== "DELIVERED" && order.status !== "CANCELLED")
          .map((order) => ({ id: order.id, status: order.status, etaMinutes: 0 })));
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!placedOrder) return;
    setTrackingOrders((previous) => previous.some((order) => order.id === placedOrder.id)
      ? previous
      : [...previous, { id: placedOrder.id, status: "PLACED", etaMinutes: 0 }]);
  }, [placedOrder]);

  const trackingOrderIds = trackingOrders.map((order) => order.id).join(",");
  useEffect(() => {
    const stops = trackingOrderIds.split(",").filter(Boolean).map((orderId) => startOrderTracking(orderId, (update) => {
          setTrackingOrders((previous) => previous.map((order) => order.id === orderId
            ? { ...order, status: update.status as OrderListEntry["status"], etaMinutes: update.etaMinutes }
            : order));
          setPlacedOrder((previous) => previous?.id === orderId && previous.status !== update.status
            ? { ...previous, status: update.status }
            : previous);
        }));
    return () => { for (const stop of stops) stop(); };
  }, [trackingOrderIds]);

  const reloadHistory = useCallback(async (): Promise<void> => {
    const response = await fetch(
      `/api/chats/${encodeURIComponent(chat.id)}/messages`,
      { cache: "no-store" },
    );
    const result: unknown = await response.json();
    if (!response.ok) {
      throw new Error(errorMessage(result, "Could not load this conversation."));
    }
    const history = parseChatHistory(result);
    if (!history || history.chat.id !== chat.id) {
      throw new Error("The conversation response was invalid.");
    }
    const loadedMessages = uiMessagesForHistory(history.messages);
    setMessages((visibleMessages) => mergeVisibleChatMessages(visibleMessages, loadedMessages));
  }, [chat.id, setMessages]);

  useEffect(() => {
    let active = true;
    setHistoryLoading(true);
    setHistoryError("");
    setMessages([]);
    void (async () => {
      try {
        await reloadHistory();
      } catch (loadError) {
        if (active) {
          setHistoryError(
            loadError instanceof Error ? loadError.message : "Could not load this conversation.",
          );
        }
      } finally {
        if (active) setHistoryLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [chat.id, setMessages]);

  useEffect(() => {
    if (isBusy) {
      wasBusy.current = true;
      return;
    }
    if (wasBusy.current) {
      wasBusy.current = false;
      if (status === "ready") {
        void reloadHistory().catch((loadError: unknown) => {
          setHistoryError(
            loadError instanceof Error ? loadError.message : "Could not refresh this conversation.",
          );
        });
      }
    }
  }, [isBusy, reloadHistory, status]);

  useEffect(() => {
    if (viewState.hasCart && viewState.cart) {
      onCartChange(viewState.cart);
    }
  }, [onCartChange, viewState]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTo({
      top: element.scrollHeight,
      behavior: status === "streaming" ? "auto" : "smooth",
    });
  }, [messages, status]);

  function sendUserMessage(text: string, fromVoice = false) {
    if (!text || isBusy || placingOrder || historyLoading) return;
    setPlacedOrder(null);
    setVoiceNeedsCart(false);
    if (fromVoice) {
      voiceTurnWasBusy.current = false;
      setVoiceStatus("processing");
      setVoiceError("");
    }
    setApprovalError("");
    setApprovalNotice("");
    setSecondApprovalPending(false);
    onChatActivity(chat.id, text);
    clearError();
    sendMessage({ text });
  }

  async function confirmOrder(message?: string): Promise<void> {
    if (placingOrder || isBusy || historyLoading) return;
    setPlacingOrder(true);
    setApprovalError("");
    setApprovalNotice("");
    try {
      const response = await fetch("/api/orders/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(message === undefined
          ? { chatId: chat.id }
          : { chatId: chat.id, message }),
        cache: "no-store",
      });
      onChatActivity(chat.id, message ?? "Yes, place order");
      const result: unknown = await response.json();
      if (!response.ok) {
        const errorText = errorMessage(result, "The order could not be placed.");
        if (
          typeof result === "object" &&
          result !== null &&
          "previewCancelled" in result &&
          result.previewCancelled === true
        ) {
          setDismissedPreviewId(viewState.preview?.confirmationId ?? null);
          setSecondApprovalPending(false);
        }
        throw new Error(errorText);
      }

      if (
        typeof result === "object" &&
        result !== null &&
        "status" in result &&
        result.status === "preview_created"
      ) {
        setApprovalNotice("A fresh preview is ready. Review it before approving in a later message.");
        if ("historySaved" in result && result.historySaved === false) {
          setApprovalError("The preview was created, but chat history could not be saved.");
        } else {
          await reloadHistory();
        }
        return;
      }

      if (
        typeof result === "object" &&
        result !== null &&
        "status" in result &&
        result.status === "awaiting_second_approval"
      ) {
        setSecondApprovalPending(true);
        setApprovalNotice("First approval recorded. Use the button once more to place this order.");
        return;
      }

      if (
        typeof result === "object" &&
        result !== null &&
        "status" in result &&
        result.status === "declined"
      ) {
        setDismissedPreviewId(viewState.preview?.confirmationId ?? null);
        setSecondApprovalPending(false);
        setApprovalNotice("Okay, I won't place the order.");
        if ("historySaved" in result && result.historySaved !== false) await reloadHistory();
        return;
      }

      if (
        typeof result !== "object" ||
        result === null ||
        !("status" in result) ||
        result.status !== "placed" ||
        !("orderId" in result) ||
        typeof result.orderId !== "string" ||
        !("orderStatus" in result) ||
        typeof result.orderStatus !== "string"
      ) {
        throw new Error("The order confirmation response was invalid.");
      }
      setPlacedOrder({ id: result.orderId, status: result.orderStatus });
      setDismissedPreviewId(viewState.preview?.confirmationId ?? null);
      setSecondApprovalPending(false);
      onCartChange({ restaurantId: null, items: [], total: 0 });
      if ("historySaved" in result && result.historySaved === false) {
        setApprovalNotice("Order placed, but its result could not be saved to chat history.");
      } else {
        try {
          await reloadHistory();
        } catch {
          setApprovalNotice("Order placed; chat history could not be refreshed.");
        }
      }
      onOrderPlaced();
      try {
        await onRefreshChats();
      } catch {
        setApprovalNotice("Order placed; chat history could not be refreshed.");
      }
    } catch (placementError) {
      setApprovalError(
        placementError instanceof Error
          ? placementError.message
          : "The order could not be placed.",
      );
    } finally {
      setPlacingOrder(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = input.trim();
    if (text && !isBusy && !placingOrder && !historyLoading) {
      setInput("");
      const fromVoice = voiceDraft;
      setVoiceDraft(false);
      const approvalAction = approvalInputAction(text, fromVoice, Boolean(visiblePreview));
      if (approvalAction === "spoken_approval") {
        handleSpokenApproval(text);
        return;
      }
      if (approvalAction === "cancel_preview") {
        if (fromVoice) {
          setVoiceStatus("processing");
          setVoiceError("");
          void confirmOrder(text).finally(() => setVoiceStatus("idle"));
        } else {
          void confirmOrder(text);
        }
      } else if (approvalAction === "typed_approval") {
        void confirmOrder(text);
      } else {
        sendUserMessage(text, fromVoice);
      }
    }
  }

  return (
    <section aria-label="Genie conversation" className="chat-panel">
      <header className="chat-header">
        <div className="chat-heading">
          <p className="eyebrow">Twiggy Genie</p>
          <h1>What would you like to eat?</h1>
          <p className="current-chat-title">{chat.title}</p>
        </div>
        <div className="chat-header-actions">
          <button className="mobile-drawer-button" onClick={onOpenHistory} type="button">
            Chats
          </button>
          <button className="mobile-drawer-button" onClick={onOpenAccount} type="button">
            Cart &amp; profile
          </button>
          <span className="online-indicator">Food, your way</span>
        </div>
      </header>
      <section aria-live="polite" className="chat-messages" ref={scrollRef}>
        {historyLoading && <p className="loading-message" role="status">Loading conversation...</p>}
        {!historyLoading && historyError && (
          <div className="chat-error" role="alert">
            <p>{historyError}</p>
            <button className="button-secondary" onClick={() => void reloadHistory()} type="button">
              Try again
            </button>
          </div>
        )}
        {!historyLoading && !historyError && messages.length === 0 && (
          <div className="conversation-welcome">
            <h2>Tell me what you’re craving.</h2>
            <p>Ask for a dish, cuisine, price range, or delivery time.</p>
          </div>
        )}
        {!historyLoading && !historyError && messages.length === 0 && memory?.hasHistory && memory.suggestion && (
          <section aria-label="Your usual order suggestion" className="usual-memory-card">
            {memory.suggestion.status === "available" && memory.suggestion.price !== null ? (
              <>
                <p>Your usual from {memory.suggestion.restaurantName ?? "your past orders"}: {memory.suggestion.name} x{memory.suggestion.quantity}, {money.format(memory.suggestion.price)}. Want me to add it?</p>
                <button disabled={isBusy || placingOrder || historyLoading} onClick={() => sendUserMessage("Add my usual")} type="button">
                  Add my usual
                </button>
              </>
            ) : (
              <>
                <p>Your usual, {memory.suggestion.name}, is no longer available safely.</p>
                {memory.suggestion.alternative
                  ? <p>A current safe option is {memory.suggestion.alternative.name} from {memory.suggestion.alternative.restaurantName}, {money.format(memory.suggestion.alternative.price)}.</p>
                  : <p>I can search for another safe option if you would like.</p>}
              </>
            )}
          </section>
        )}
        {messages.map((message) => {
          return (
            <article className="chat-message" data-role={message.role} key={message.id}>
              {message.parts.map((part, index) => {
                if (part.type === "text") {
                  return (
                    message.role === "assistant"
                      ? <AssistantMarkdown key={`${message.id}-${index}`} text={part.text} />
                      : <p className="chat-part" key={`${message.id}-${index}`}>{part.text}</p>
                  );
                }
                const activity = getToolActivity(part, message.id, index);
                return activity
                  ? <ToolTrace activity={activity} key={activity.key} />
                  : null;
              })}
            </article>
          );
        })}
        {isBusy && (
          <article className="chat-message pending-assistant-message" data-role="assistant" aria-live="polite">
            <p className="loading-message" role="status">
              <span className="loading-dots" aria-hidden="true" />
              {status === "submitted" ? "Sending your message..." : "Genie is responding..."}
            </p>
          </article>
        )}
        {(error || retryableTimeoutReply) && (
          <div className="chat-error" role="alert">
            <p>{error
              ? "Chat could not be completed. Your tool results and any saved reply are still available in this chat."
              : "This request timed out. The saved tool results are available; you can retry."}</p>
            <button
              className="button-secondary"
              disabled={!retryText || isBusy || placingOrder || historyLoading}
              onClick={() => {
                clearError();
                sendUserMessage(retryText);
              }}
              type="button"
            >Retry</button>
          </div>
        )}
      </section>
      <div className="chat-bottom">
        {visiblePreview && (
          <OrderPreview
            approveButtonRef={approveButtonRef}
            cardRef={previewCardRef}
            disabled={isBusy || placingOrder || historyLoading}
            highlighted={highlightApprovalButton}
            onApprove={() => void confirmOrder()}
            preview={visiblePreview}
            secondApprovalPending={secondApprovalPending}
          />
        )}
        {approvalNotice && <p className="preview-note" role="status">{approvalNotice}</p>}
        {voiceNeedsCart && approvalNotice && (
          <button className="button-secondary" onClick={onOpenAccount} type="button">
            Show my cart
          </button>
        )}
        {approvalError && <p className="form-error" role="alert">{approvalError}</p>}
        {placedOrder && (
          <section aria-label="Order placed" className="order-preview" role="status">
            <p className="eyebrow">Order placed</p>
            <p>Order ID: <strong>{placedOrder.id}</strong></p>
            <p>Status: <strong>{placedOrder.status}</strong></p>
          </section>
        )}
        {trackingOrders.length > 0 && (
          <section aria-label="Live order tracking" className="tracking-list" aria-live="polite">
            {trackingOrders.map((order) => (
              <article className="order-preview tracking-card" key={order.id}>
                <p className="eyebrow">Live order tracking</p>
                <p>Order <strong>{order.id}</strong></p>
                <p>Status: <strong>{order.status.replaceAll("_", " ")}</strong></p>
                <p>{order.status === "DELIVERED" ? "Delivered" : order.status === "CANCELLED" ? "Cancelled" : `Estimated time remaining: ${order.etaMinutes} min`}</p>
              </article>
            ))}
          </section>
        )}
        <form className="chat-form" onSubmit={submit}>
          <div className="voice-controls">
            {speechRecognitionAvailable ? (
              <>
                <label className="voice-language">
                  <span>Speech language</span>
                  <select
                    aria-label="Speech language"
                    disabled={isBusy || placingOrder || historyLoading || voiceStatus === "listening"}
                    onChange={(event) => setVoiceLanguage(event.target.value as "en-IN" | "hi-IN")}
                    value={voiceLanguage}
                  >
                    <option value="en-IN">English (India)</option>
                    <option value="hi-IN">Hindi (India)</option>
                  </select>
                </label>
                <button
                  aria-label={voiceStatus === "listening" ? "Stop listening" : "Start voice input"}
                  className="button-secondary voice-button"
                  disabled={isBusy || placingOrder || historyLoading || Boolean(historyError)}
                  onClick={toggleListening}
                  type="button"
                >
                  {voiceStatus === "listening" ? "Stop listening" : "Use microphone"}
                </button>
              </>
            ) : (
              <span className="voice-fallback" role="status">Voice input isn’t supported in this browser. Typing still works.</span>
            )}
            <label className="voice-read-toggle">
              <input
                checked={readRepliesAloud}
                onChange={(event) => {
                  setReadRepliesAloud(event.target.checked);
                  if (!event.target.checked) stopSpeaking();
                }}
                type="checkbox"
              />
              Read replies aloud
            </label>
            {isSpeaking && <button className="button-secondary voice-button" onClick={stopSpeaking} type="button">Stop speaking</button>}
          </div>
          {voiceStatus === "listening" && <p className="voice-state" role="status">Listening… Edit the transcript before sending.</p>}
          {voiceStatus === "processing" && <p className="voice-state" role="status">Processing your message…</p>}
          {voiceStatus === "error" && voiceError && <p className="voice-error" role="alert">{voiceError}</p>}
          <input
            aria-label="Message Genie"
            className="chat-input"
            disabled={isBusy || placingOrder || historyLoading || Boolean(historyError)}
            onChange={(event) => setInput(event.target.value)}
            placeholder="Ask Genie for a meal..."
            value={input}
          />
          <button
            disabled={isBusy || placingOrder || historyLoading || Boolean(historyError) || !input.trim()}
            type="submit"
          >
            Send
          </button>
        </form>
      </div>
    </section>
  );
}

function ChatSidebar({
  chats,
  selectedChatId,
  drawerOpen,
  orders,
  ordersLoading,
  ordersError,
  creatingChat,
  onNewChat,
  onSelectChat,
  onRefreshOrders,
  memoryHasHistory,
  clearingMemory,
  onClearMemory,
  memoryNotice,
}: {
  chats: ChatSummary[];
  selectedChatId: string | null;
  drawerOpen: boolean;
  orders: OrderListEntry[];
  ordersLoading: boolean;
  ordersError: string;
  creatingChat: boolean;
  onNewChat: () => void;
  onSelectChat: (chat: ChatSummary) => void;
  onRefreshOrders: () => void;
  memoryHasHistory: boolean;
  clearingMemory: boolean;
  onClearMemory: () => void;
  memoryNotice: string;
}) {
  return (
    <aside
      aria-label="Chat history and orders"
      className={`chat-sidebar${drawerOpen ? " drawer-open" : ""}`}
    >
      <button className="new-chat-button" disabled={creatingChat} onClick={onNewChat} type="button">
        {creatingChat ? "Creating..." : "+ New chat"}
      </button>
      <form action="/api/auth/logout" method="post">
        <button className="button-secondary" type="submit">Log out</button>
      </form>
      <section className="sidebar-section">
        <h2>History</h2>
        {chats.length === 0 && <p className="muted-copy">No chats yet.</p>}
        <nav aria-label="Past chats" className="chat-history-list">
          {chats.map((chat) => (
            <button
              aria-current={chat.id === selectedChatId ? "page" : undefined}
              className={`history-item${chat.id === selectedChatId ? " selected" : ""}`}
              key={chat.id}
              onClick={() => onSelectChat(chat)}
              type="button"
            >
              <span>{chat.title || "New chat"}</span>
              <small>{new Date(chat.updatedAt).toLocaleDateString()}</small>
            </button>
          ))}
        </nav>
      </section>
      <section aria-labelledby="orders-title" className="sidebar-section my-orders">
        <div className="sidebar-section-heading">
          <h2 id="orders-title">My orders</h2>
          <button
            aria-label="Refresh order statuses"
            className="icon-button"
            disabled={ordersLoading}
            onClick={onRefreshOrders}
            type="button"
          >
            ↻
          </button>
        </div>
        {ordersLoading && <p role="status">Loading orders...</p>}
        {!ordersLoading && ordersError && <p className="form-error" role="alert">{ordersError}</p>}
        {!ordersLoading && !ordersError && orders.length === 0 && (
          <p className="muted-copy">No orders yet.</p>
        )}
        {!ordersLoading && !ordersError && orders.length > 0 && (
          <ul className="order-history-list">
            {orders.map((order) => (
              <li key={order.id}>
                <div>
                  <strong>{order.status.replaceAll("_", " ")}</strong>
                  <small>{order.id}</small>
                  <small>{new Date(order.createdAt).toLocaleString()}</small>
                </div>
                <span>{money.format(order.total)}</span>
              </li>
            ))}
          </ul>
        )}
        <button
          className="button-secondary clear-memory-button"
          disabled={!memoryHasHistory || clearingMemory}
          onClick={onClearMemory}
          type="button"
        >
          {clearingMemory ? "Clearing..." : "Clear my history"}
        </button>
        {memoryNotice && <p className="muted-copy" role="status">{memoryNotice}</p>}
      </section>
    </aside>
  );
}

export function GenieChat() {
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [selectedChat, setSelectedChat] = useState<ChatSummary | null>(null);
  const [orders, setOrders] = useState<OrderListEntry[]>([]);
  const [cart, setCart] = useState<CartView | null>(null);
  const [cartLoading, setCartLoading] = useState(true);
  const [cartError, setCartError] = useState("");
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState("");
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [workspaceError, setWorkspaceError] = useState("");
  const [creatingChat, setCreatingChat] = useState(false);
  const [drawer, setDrawer] = useState<"history" | "account" | null>(null);
  const [ordersReload, setOrdersReload] = useState(0);
  const [preferenceMemory, setPreferenceMemory] = useState<PreferenceMemoryView | null>(null);
  const [memoryLoading, setMemoryLoading] = useState(true);
  const [clearingMemory, setClearingMemory] = useState(false);
  const [memoryNotice, setMemoryNotice] = useState("");

  const refreshPreferenceMemory = useCallback(async (): Promise<void> => {
    const response = await fetch("/api/orders/memory", { cache: "no-store" });
    const result: unknown = await response.json();
    const parsed = preferenceMemorySchema.safeParse(result);
    if (!response.ok || !parsed.success) throw new Error("Could not load your order memory.");
    setPreferenceMemory(parsed.data);
  }, []);

  const clearPreferenceMemory = useCallback(async (): Promise<void> => {
    if (clearingMemory || !preferenceMemory?.hasHistory) return;
    setClearingMemory(true);
    setMemoryNotice("");
    try {
      const response = await fetch("/api/orders/memory", { method: "DELETE", cache: "no-store" });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorMessage(result, "Could not clear your history."));
      setPreferenceMemory({
        hasHistory: false, mostOrderedDishes: [], mostOrderedRestaurants: [],
        usualDiet: null, usualSpiceLevel: null, lastOrder: null, suggestion: null,
      });
      setMemoryNotice("Your order memory was cleared. Your orders were not deleted.");
    } catch (error) {
      setMemoryNotice(error instanceof Error ? error.message : "Could not clear your history.");
    } finally {
      setClearingMemory(false);
    }
  }, [clearingMemory, preferenceMemory]);

  useEffect(() => {
    let active = true;
    void refreshPreferenceMemory().catch(() => undefined).finally(() => {
      if (active) setMemoryLoading(false);
    });
    return () => { active = false; };
  }, [refreshPreferenceMemory]);

  async function createChat(): Promise<ChatSummary> {
    const response = await fetch("/api/chats", {
      method: "POST",
      cache: "no-store",
    });
    const result: unknown = await response.json();
    if (!response.ok) throw new Error(errorMessage(result, "Could not create a new chat."));
    const chat = typeof result === "object" && result !== null && "chat" in result
      ? parseChatSummary(result.chat)
      : null;
    if (!chat) throw new Error("The new chat response was invalid.");
    return chat;
  }

  async function refreshChats(): Promise<void> {
    const response = await fetch("/api/chats", { cache: "no-store" });
    const result: unknown = await response.json();
    if (!response.ok) throw new Error(errorMessage(result, "Could not load chat history."));
    const loadedChats = parseChatList(result);
    if (!loadedChats) throw new Error("The chat list response was invalid.");
    setChats(loadedChats);
  }

  useEffect(() => {
    let active = true;
    setWorkspaceLoading(true);
    setWorkspaceError("");
    void (async () => {
      try {
        const response = await fetch("/api/chats", { cache: "no-store" });
        const result: unknown = await response.json();
        if (!response.ok) throw new Error(errorMessage(result, "Could not load chat history."));
        let loadedChats = parseChatList(result);
        if (!loadedChats) throw new Error("The chat list response was invalid.");
        if (loadedChats.length === 0) {
          const firstChat = await createChat();
          loadedChats = [firstChat];
        }
        if (active) {
          setChats(loadedChats);
          setSelectedChat(loadedChats[0] ?? null);
        }
      } catch (error) {
        if (active) {
          setWorkspaceError(
            error instanceof Error ? error.message : "Could not load chat history.",
          );
        }
      } finally {
        if (active) setWorkspaceLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setOrdersLoading(true);
    setOrdersError("");
    void (async () => {
      try {
        const response = await fetch("/api/orders", { cache: "no-store" });
        const result: unknown = await response.json();
        if (!response.ok) throw new Error(errorMessage(result, "Could not load your orders."));
        const loadedOrders = parseOrderList(result);
        if (!loadedOrders) throw new Error("The orders response was invalid.");
        if (active) setOrders(loadedOrders);
      } catch (error) {
        if (active) {
          setOrdersError(
            error instanceof Error ? error.message : "Could not load your orders.",
          );
        }
      } finally {
        if (active) setOrdersLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [ordersReload]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch("/api/cart", { cache: "no-store" });
        const result: unknown = await response.json();
        if (!response.ok) throw new Error(errorMessage(result, "Could not load your cart."));
        const loadedCart = parseCartView(result);
        if (!loadedCart) throw new Error("The cart response was invalid.");
        if (active) {
          setCart(loadedCart);
          setCartError("");
        }
      } catch (error) {
        if (active) {
          setCartError(error instanceof Error ? error.message : "Could not load your cart.");
        }
      } finally {
        if (active) setCartLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function startNewChat(): Promise<void> {
    if (creatingChat) return;
    setCreatingChat(true);
    setWorkspaceError("");
    try {
      const chat = await createChat();
      setChats((previous) => [chat, ...previous.filter((item) => item.id !== chat.id)]);
      setSelectedChat(chat);
      setDrawer(null);
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : "Could not create a new chat.");
    } finally {
      setCreatingChat(false);
    }
  }

  function selectChat(chat: ChatSummary): void {
    setSelectedChat(chat);
    setDrawer(null);
  }

  function recordChatActivity(chatId: string, text: string): void {
    setChats((previous) => previous
      .map((chat) => chat.id === chatId
        ? {
          ...chat,
          title: chat.title === "New chat"
            ? text.trim().replace(/\s+/g, " ").slice(0, 72) || "New chat"
            : chat.title,
          updatedAt: new Date().toISOString(),
        }
        : chat)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)));
  }

  return (
    <main className="genie-workspace">
      {drawer && (
        <button
          aria-label="Close side panel"
          className="drawer-backdrop"
          onClick={() => setDrawer(null)}
          type="button"
        />
      )}
      <ChatSidebar
        chats={chats}
        creatingChat={creatingChat}
        drawerOpen={drawer === "history"}
        onNewChat={() => void startNewChat()}
        onRefreshOrders={() => setOrdersReload((value) => value + 1)}
        onSelectChat={selectChat}
        orders={orders}
        ordersError={ordersError}
        ordersLoading={ordersLoading}
        selectedChatId={selectedChat?.id ?? null}
        memoryHasHistory={preferenceMemory?.hasHistory ?? false}
        clearingMemory={clearingMemory}
        onClearMemory={() => void clearPreferenceMemory()}
        memoryNotice={memoryNotice}
      />
      <div className="chat-center">
        {workspaceLoading && <p className="loading-message" role="status">Loading your chats...</p>}
        {!workspaceLoading && workspaceError && (
          <div className="chat-error" role="alert">
            <p>{workspaceError}</p>
            <button className="button-secondary" onClick={() => window.location.reload()} type="button">
              Try again
            </button>
          </div>
        )}
        {!workspaceLoading && !workspaceError && selectedChat && (
          <ChatConversation
            chat={selectedChat}
            key={selectedChat.id}
            onChatActivity={recordChatActivity}
            onCartChange={setCart}
            onOpenAccount={() => setDrawer("account")}
            onOpenHistory={() => setDrawer("history")}
            onOrderPlaced={() => setOrdersReload((value) => value + 1)}
            onRefreshChats={refreshChats}
            memory={memoryLoading ? null : preferenceMemory}
          />
        )}
      </div>
      <aside
        aria-label="Order and profile"
        className={`side-panel${drawer === "account" ? " drawer-open" : ""}`}
      >
        <CartPanel cart={cart} error={cartError} loading={cartLoading} />
        <ProfilePanel />
      </aside>
    </main>
  );
}
