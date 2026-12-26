import { useCallback, useEffect, useRef, useState } from 'react';
import { LogOut, Menu, RefreshCw, X, AlertCircle } from 'lucide-react';
import { apiRequest, setAuthToken } from './lib/api.ts';
import { shouldCloseOnEscape } from './lib/a11y.ts';
import { signOutFirebase } from './lib/firebase.ts';
import type {
  BatterStatDTO,
  BowlerStatDTO,
  ChatMessageDTO,
  DeliveryDTO,
  InsightsDTO,
  LeaderboardEntryDTO,
  MatchListItem,
  MatchSnapshotDTO,
  PredictionDTO,
  ScoreboardDTO,
  UserDTO,
} from './types/cricket.ts';
import { AuthModal } from './components/AuthModal.tsx';
import { ScoreboardHero } from './components/ScoreboardHero.tsx';
import { CommentaryFeed } from './components/CommentaryFeed.tsx';
import { PredictionsPanel } from './components/PredictionsPanel.tsx';
import { LeaderboardPanel } from './components/LeaderboardPanel.tsx';
import { ChatPanel } from './components/ChatPanel.tsx';
import { AskMatchPanel } from './components/AskMatchPanel.tsx';
import { AnalyticsView } from './components/AnalyticsView.tsx';
import { OverviewSection } from './components/OverviewSection.tsx';

type NavTab = 'overview' | 'live' | 'predictions' | 'leaderboard' | 'analytics';

const NAV_ITEMS: { key: NavTab; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'live', label: 'Live Match' },
  { key: 'predictions', label: 'Predictions' },
  { key: 'leaderboard', label: 'Leaderboard' },
  { key: 'analytics', label: 'Analytics' },
];

const DEMO_MATCH_ID = 'demo';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [language, setLanguage] = useState<'en' | 'ta'>('en');

  const [user, setUser] = useState<UserDTO | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [matches, setMatches] = useState<MatchListItem[]>([]);
  const [snapshot, setSnapshot] = useState<MatchSnapshotDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');
  const [adminBusy, setAdminBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [matchResetKey, setMatchResetKey] = useState(0);

  const lastSeqRef = useRef<number>(0);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const mobileMenuToggleRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!mobileMenuOpen) return;

    function handleKeyDown(e: KeyboardEvent) {
      if (shouldCloseOnEscape(e.key)) {
        e.preventDefault();
        setMobileMenuOpen(false);
        mobileMenuToggleRef.current?.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [mobileMenuOpen]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3500);
  }, []);

  const fetchInitialData = useCallback(async () => {
    setLoadError(null);
    try {
      const [listRes, snapRes] = await Promise.all([
        apiRequest<{ matches: MatchListItem[] }>('/api/matches'),
        apiRequest<MatchSnapshotDTO>(`/api/matches/${DEMO_MATCH_ID}`),
      ]);
      setMatches(listRes.matches);
      setSnapshot(snapRes);
      lastSeqRef.current = snapRes.scoreboard.lastSeq;
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load match data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchInitialData();
  }, [fetchInitialData]);

  // WebSocket connection with automatic reconnection & missed-ball replay
  useEffect(() => {
    if (loading) return;

    let disposed = false;
    let attempt = 0;

    function connect() {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const since = lastSeqRef.current;
      const wsUrl = `${protocol}//${window.location.host}/ws?matchId=${DEMO_MATCH_ID}&since=${since}`;
      setWsStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        attempt = 0;
        setWsStatus('live');
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(event.data as string) as {
            type: string;
            seq?: number;
            ball?: DeliveryDTO;
            scoreboard?: ScoreboardDTO;
            playerStats?: { batters: BatterStatDTO[]; bowlers: BowlerStatDTO[] };
            insights?: InsightsDTO;
            commentaryEn?: string;
            commentaryTa?: string;
            aiCommentaryStatus?: string;
            leaderboard?: LeaderboardEntryDTO[];
            message?: ChatMessageDTO;
            innings?: number;
            over?: number;
            actualRuns?: number;
            highlights?: string[];
            winner?: string;
            newInnings?: number;
            targetScore?: number;
          };

          if (msg.type === 'ball' && msg.ball) {
            const incomingBall = msg.ball;
            if (incomingBall.seq > lastSeqRef.current) {
              lastSeqRef.current = incomingBall.seq;
            }
            setSnapshot((prev) => {
              if (!prev) return prev;
              const exists = prev.deliveries.some((d) => d.seq === incomingBall.seq);
              const nextDeliveries = exists
                ? prev.deliveries
                : [incomingBall, ...prev.deliveries].slice(0, 60);

              const nextOverProg = [...prev.overProgression];
              if (!exists) {
                const overNum = incomingBall.over + 1;
                const idx = nextOverProg.findIndex((p) => p.over === overNum);
                if (idx >= 0) {
                  const curr = { ...nextOverProg[idx] };
                  if (incomingBall.innings === 1) {
                    curr.innings1 = incomingBall.scoreAfter;
                    curr.runs1 += incomingBall.totalRuns;
                    if (incomingBall.isWicket) curr.w1 += 1;
                  } else {
                    curr.innings2 = incomingBall.scoreAfter;
                    curr.runs2 += incomingBall.totalRuns;
                    if (incomingBall.isWicket) curr.w2 += 1;
                  }
                  nextOverProg[idx] = curr;
                } else {
                  nextOverProg.push({
                    over: overNum,
                    innings1: incomingBall.innings === 1 ? incomingBall.scoreAfter : undefined,
                    innings2: incomingBall.innings === 2 ? incomingBall.scoreAfter : undefined,
                    runs1: incomingBall.innings === 1 ? incomingBall.totalRuns : 0,
                    runs2: incomingBall.innings === 2 ? incomingBall.totalRuns : 0,
                    w1: incomingBall.innings === 1 && incomingBall.isWicket ? 1 : 0,
                    w2: incomingBall.innings === 2 && incomingBall.isWicket ? 1 : 0,
                  });
                }
              }

              return {
                ...prev,
                match: {
                  ...prev.match,
                  lastSeq: Math.max(prev.match.lastSeq, incomingBall.seq),
                  currentInnings: msg.scoreboard?.currentInnings ?? prev.match.currentInnings,
                  targetScore: msg.scoreboard?.targetScore ?? prev.match.targetScore,
                  status: (msg.scoreboard?.status as MatchSnapshotDTO['match']['status']) ?? prev.match.status,
                  winner: msg.scoreboard?.winner ?? prev.match.winner,
                },
                scoreboard: msg.scoreboard ?? prev.scoreboard,
                playerStats: msg.playerStats ?? prev.playerStats,
                insights: msg.insights ?? prev.insights,
                deliveries: nextDeliveries,
                overProgression: nextOverProg,
              };
            });
          } else if (msg.type === 'commentary_update' && typeof msg.seq === 'number') {
            setSnapshot((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                deliveries: prev.deliveries.map((d) =>
                  d.seq === msg.seq
                    ? {
                        ...d,
                        commentaryEn: msg.commentaryEn ?? d.commentaryEn,
                        commentaryTa: msg.commentaryTa ?? d.commentaryTa,
                        aiCommentaryStatus: msg.aiCommentaryStatus ?? d.aiCommentaryStatus,
                      }
                    : d,
                ),
              };
            });
          } else if (msg.type === 'prediction_scored' && Array.isArray(msg.leaderboard)) {
            setSnapshot((prev) => {
              if (!prev) return prev;
              return { ...prev, leaderboard: msg.leaderboard! };
            });
            showToast(
              `Over ${msg.over} completed (${msg.actualRuns} runs) — leaderboard updated`,
            );
            // Refresh authenticated snapshot to reflect newly scored personal predictions
            void apiRequest<MatchSnapshotDTO>(`/api/matches/${DEMO_MATCH_ID}`)
              .then((fresh) => {
                setSnapshot((prev) =>
                  prev
                    ? {
                        ...prev,
                        userPredictions: fresh.userPredictions,
                        allPlayerStats: fresh.allPlayerStats,
                        innings: fresh.innings,
                      }
                    : fresh,
                );
              })
              .catch(() => {});
          } else if (msg.type === 'chat' && msg.message) {
            const incomingChat = msg.message;
            setSnapshot((prev) => {
              if (!prev) return prev;
              if (prev.chatMessages.some((m) => m.id === incomingChat.id)) return prev;
              return {
                ...prev,
                chatMessages: [...prev.chatMessages, incomingChat].slice(-80),
              };
            });
          } else if (msg.type === 'innings_change') {
            showToast(`Innings break — target set at ${msg.targetScore}`);
            void fetchInitialData();
          } else if (msg.type === 'innings_highlights' && Array.isArray(msg.highlights)) {
            setSnapshot((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                innings: prev.innings.map((i) =>
                  i.inningsNumber === msg.innings
                    ? { ...i, summaryHighlights: msg.highlights! }
                    : i,
                ),
              };
            });
          } else if (msg.type === 'match_completed' && msg.winner) {
            showToast(msg.winner);
          } else if (msg.type === 'match_reset') {
            lastSeqRef.current = 0;
            setMatchResetKey((key) => key + 1);
            showToast('New live match started');
            void fetchInitialData();
          }
        } catch (err) {
          console.error('WebSocket message parse error:', err);
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setWsStatus('reconnecting');
        attempt += 1;
        const delay = Math.min(8000, 1000 * 2 ** Math.min(attempt, 3));
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [fetchInitialData, loading, showToast]);

  const handleAuthenticated = useCallback(
    async (token: string, nextUser: UserDTO) => {
      setAuthToken(token);
      setUser(nextUser);
      showToast(`Signed in as ${nextUser.name}`);
      await fetchInitialData();
    },
    [fetchInitialData, showToast],
  );

  const handleLogout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network errors on logout
    }
    try {
      await signOutFirebase();
    } catch {
      // ignore if user wasn't signed in via Google
    }
    setAuthToken(null);
    setUser(null);
    showToast('Signed out');
    void fetchInitialData();
  }, [fetchInitialData, showToast]);

  const handleSimulateBall = useCallback(
    async (count: number) => {
      setAdminBusy(true);
      try {
        await apiRequest(`/api/matches/${DEMO_MATCH_ID}/simulate`, {
          method: 'POST',
          body: JSON.stringify({ count }),
        });
        showToast(count === 1 ? 'Simulated next delivery' : `Simulated ${count} deliveries`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Simulation failed');
      } finally {
        setAdminBusy(false);
      }
    },
    [showToast],
  );

  const handleResetMatch = useCallback(async () => {
    setAdminBusy(true);
    try {
      await apiRequest(`/api/matches/${DEMO_MATCH_ID}/reset`, { method: 'POST' });
      lastSeqRef.current = 0;
      await fetchInitialData();
      showToast('Demo match reset');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setAdminBusy(false);
    }
  }, [fetchInitialData, showToast]);

  const handlePredictionSubmitted = useCallback(
    (pred: PredictionDTO) => {
      setSnapshot((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          userPredictions: [
            pred,
            ...prev.userPredictions.filter((existing) => existing.id !== pred.id),
          ],
        };
      });
      void apiRequest<{ leaderboard: LeaderboardEntryDTO[] }>(
        `/api/matches/${DEMO_MATCH_ID}/leaderboard`,
      )
        .then((res) => {
          setSnapshot((prev) => (prev ? { ...prev, leaderboard: res.leaderboard } : prev));
        })
        .catch(() => {});
    },
    [],
  );

  const handleChatMessageSent = useCallback((msg: ChatMessageDTO) => {
    setSnapshot((prev) => {
      if (!prev) return prev;
      if (prev.chatMessages.some((m) => m.id === msg.id)) return prev;
      return { ...prev, chatMessages: [...prev.chatMessages, msg].slice(-80) };
    });
  }, []);

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex flex-col">
      {/* Top Bar Contract: 3 clean zones separated by gap-8 */}
      <header className="sticky top-0 z-40 bg-[#070B14]/92 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className="text-lg font-display font-bold tracking-tight text-white hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
          >
            Krikbuzz <span className="text-emerald-400">Live</span>
          </button>

          {/* Zone 2: 5 concise single-line nav links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                  activeTab === item.key
                    ? 'text-white border-emerald-400'
                    : 'text-slate-400 hover:text-slate-100 border-transparent'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center gap-2 shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="px-3.5 py-2 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                title={`Signed in as ${user.email} (${user.role})`}
              >
                <span className="max-w-[120px] truncate">{user.name}</span>
                <LogOut className="w-3.5 h-3.5 text-slate-400" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#05110C] font-semibold text-xs transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}

            <button
              ref={mobileMenuToggleRef}
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile navigation drawer */}
        {mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="md:hidden border-t border-slate-800 bg-[#0B1120] px-4 py-3 flex flex-wrap gap-2"
          >
            {NAV_ITEMS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setActiveTab(item.key);
                  setMobileMenuOpen(false);
                }}
                className={`px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  activeTab === item.key
                    ? 'bg-emerald-500 text-[#05110C]'
                    : 'bg-slate-900 text-slate-300'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl bg-emerald-500/15 border border-emerald-500/35 px-4 py-2.5 text-sm text-emerald-200"
          >
            {toast}
          </div>
        )}

        {loading ? (
          <div className="space-y-6" aria-busy="true" aria-label="Loading live match centre">
            <div className="h-72 rounded-2xl bg-[#0D1422] border border-slate-800 animate-pulse" />
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 h-80 rounded-2xl bg-[#0D1422] border border-slate-800 animate-pulse" />
              <div className="h-80 rounded-2xl bg-[#0D1422] border border-slate-800 animate-pulse" />
            </div>
          </div>
        ) : loadError || !snapshot ? (
          <div
            role="alert"
            className="rounded-2xl bg-[#0D1422] border border-red-500/35 p-8 text-center space-y-4"
          >
            <AlertCircle className="w-8 h-8 text-red-400 mx-auto" />
            <div>
              <h2 className="text-lg font-semibold text-white">Unable to load match data</h2>
              <p className="text-sm text-slate-400 mt-1">{loadError ?? 'Please try again.'}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void fetchInitialData();
              }}
              className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#05110C] font-semibold text-sm inline-flex items-center gap-2 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              Retry
            </button>
          </div>
        ) : (
          <>
            <ScoreboardHero
              snapshot={snapshot}
              wsStatus={wsStatus}
              user={user}
              adminBusy={adminBusy}
              onSimulateBall={(count) => void handleSimulateBall(count)}
              onResetMatch={() => void handleResetMatch()}
            />

            {activeTab === 'overview' && (
              <>
                <OverviewSection
                  matches={matches}
                  snapshot={snapshot}
                  user={user}
                  onNavigate={setActiveTab}
                  onFavouritesUpdated={setUser}
                  onOpenAuth={() => setAuthModalOpen(true)}
                />
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-7">
                    <CommentaryFeed
                      deliveries={snapshot.deliveries}
                      language={language}
                      onLanguageChange={setLanguage}
                    />
                  </div>
                  <div className="lg:col-span-5 space-y-6">
                    <AskMatchPanel
                      key={`${DEMO_MATCH_ID}:${matchResetKey}`}
                      matchId={DEMO_MATCH_ID}
                      matchResetKey={matchResetKey}
                    />
                  </div>
                </div>
              </>
            )}

            {activeTab === 'live' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 space-y-6">
                  <CommentaryFeed
                    deliveries={snapshot.deliveries}
                    language={language}
                    onLanguageChange={setLanguage}
                  />
                </div>
                <div className="lg:col-span-5 space-y-6">
                  <ChatPanel
                    matchId={snapshot.match.id}
                    messages={snapshot.chatMessages}
                    user={user}
                    onOpenAuth={() => setAuthModalOpen(true)}
                    onMessageSent={handleChatMessageSent}
                  />
                  <AskMatchPanel
                    key={`${DEMO_MATCH_ID}:${matchResetKey}`}
                    matchId={DEMO_MATCH_ID}
                    matchResetKey={matchResetKey}
                  />
                </div>
              </div>
            )}

            {activeTab === 'predictions' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7">
                  <PredictionsPanel
                    snapshot={snapshot}
                    user={user}
                    onOpenAuth={() => setAuthModalOpen(true)}
                    onPredictionSubmitted={handlePredictionSubmitted}
                  />
                </div>
                <div className="lg:col-span-5">
                  <LeaderboardPanel
                    entries={snapshot.leaderboard}
                    currentUserId={user?.id}
                  />
                </div>
              </div>
            )}

            {activeTab === 'leaderboard' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-8">
                  <LeaderboardPanel
                    entries={snapshot.leaderboard}
                    currentUserId={user?.id}
                  />
                </div>
                <div className="lg:col-span-4">
                  <ChatPanel
                    matchId={snapshot.match.id}
                    messages={snapshot.chatMessages}
                    user={user}
                    onOpenAuth={() => setAuthModalOpen(true)}
                    onMessageSent={handleChatMessageSent}
                  />
                </div>
              </div>
            )}

            {activeTab === 'analytics' && <AnalyticsView snapshot={snapshot} />}
          </>
        )}
      </main>

      <footer className="border-t border-slate-800/80 py-6 mt-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <span>Krikbuzz Live · Real-Time Cricket Match Centre</span>
          <span>Win probabilities and projected totals are statistical estimates.</span>
        </div>
      </footer>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(token, nextUser) => void handleAuthenticated(token, nextUser)}
      />
    </div>
  );
}
