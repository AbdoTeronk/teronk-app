import { useState, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { X, MessageCircleQuestion, Send, ArrowRight, Loader2, BadgeCheck, User as UserIcon, Clock } from 'lucide-react';
import type { CommunityQuestion, CommunityAnswer } from '../types';
import { dataService } from '../lib/data-service';
import { timeAgo } from '../lib/time-ago';
import { createLogger } from '../lib/logger';
// V21 Phase 21 — focus trap on the community-QA panel.
import { useFocusTrap } from '../hooks/use-focus-trap';
// V57: gate posting — createQuestionRemote/createAnswerRemote have no
// free-tier fallback (see docs/FREE_TIER_MODE.md); browsing still works.
import { FREE_TIER_UNAVAILABLE } from '../lib/free-tier-flags';

const log = createLogger('CommunityQAModal');

interface CommunityQAModalProps {
  lang: 'ar' | 'en';
  isOpen: boolean;
  onClose: () => void;
  currentUser: { uid: string; name: string; avatar?: string; isVendor?: boolean } | null;
  onRequireLogin: () => void;
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export default function CommunityQAModal({
  lang, isOpen, onClose, currentUser, onRequireLogin, showToast,
}: CommunityQAModalProps) {
  const isRtl = lang === 'ar';
  const [questions, setQuestions] = useState<CommunityQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  // V55: Track errors separately so we can show appropriate UI
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openQuestion, setOpenQuestion] = useState<CommunityQuestion | null>(null);
  const [answers, setAnswers] = useState<CommunityAnswer[]>([]);
  const [showAsk, setShowAsk] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [newAnswer, setNewAnswer] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // V21 Phase 21 — focus trap on the QA panel (active only when open).
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, isOpen);

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    setLoadError(null); // V55: Reset error on open
    const unsub = dataService.subscribeToQuestions((qs) => {
      setQuestions(qs);
      setLoading(false);
      // V55: If we got data, clear any previous error
      if (qs.length > 0) setLoadError(null);
    });
    return unsub;
  }, [isOpen]);

  useEffect(() => {
    if (!openQuestion?.id) { setAnswers([]); return; }
    const unsub = dataService.subscribeToAnswers(openQuestion.id, setAnswers);
    return unsub;
  }, [openQuestion?.id]);

  if (!isOpen) return null;

  const requireAuth = () => {
    if (!currentUser) { onRequireLogin(); return false; }
    return true;
  };

  const handleAsk = async () => {
    if (FREE_TIER_UNAVAILABLE.communityQA) return; // guarded in the UI too
    if (!requireAuth() || !currentUser) return;
    if (!newTitle.trim() || submitting) return;
    setSubmitting(true);
    try {
      // FIX #5: authorId/authorName/authorAvatar are no longer sent — the
      // server derives them from the caller's real profile (see
      // createQuestion in functions/src/index.ts).
      await dataService.askQuestion(newTitle.trim(), newBody.trim() || undefined, 'general');
      setNewTitle('');
      setNewBody('');
      setShowAsk(false);
      showToast?.(isRtl ? 'تم نشر سؤالك للزملاء' : 'Your question was posted', 'success');
    } catch (err) {
      // V55: Show the actual error message from our improved error handler
      const message = err instanceof Error ? err.message : (isRtl ? 'تعذر نشر السؤال، حاول مرة أخرى' : 'Could not post the question, try again');
      showToast?.(message, 'error');
      log.error('askQuestion failed', err instanceof Error ? err : undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAnswer = async () => {
    if (FREE_TIER_UNAVAILABLE.communityQA) return; // guarded in the UI too
    if (!requireAuth() || !currentUser || !openQuestion?.id) return;
    if (!newAnswer.trim() || submitting) return;
    setSubmitting(true);
    try {
      // FIX #5: authorName/authorAvatar/isVendor are no longer sent —
      // the server derives them from the caller's real profile (see
      // createAnswer in functions/src/index.ts), so passing them here
      // would do nothing except pass values the function now ignores.
      await dataService.answerQuestion(openQuestion.id, newAnswer.trim());
      setNewAnswer('');
    } catch (err) {
      showToast?.(isRtl ? 'تعذر إرسال الرد' : 'Could not send the answer', 'error');
      log.error('answerQuestion failed', err instanceof Error ? err : undefined);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4 animate-fade-in">
      <motion.div
        ref={panelRef}
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 40, opacity: 0 }}
        className="w-full sm:max-w-lg h-[92vh] sm:h-[640px] bg-surface rounded-t-3xl sm:rounded-2xl border border-outline-variant shadow-2xl flex flex-col overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label={isRtl ? 'سؤال زملاء' : 'Ask Colleagues'}
      >
        {/* Header */}
        <div className="flex items-center gap-3 px-5 py-4 border-b border-outline-variant/70 bg-primary text-on-primary shrink-0">
          {openQuestion ? (
            <button onClick={() => setOpenQuestion(null)} aria-label={isRtl ? 'رجوع' : 'Back'} className="p-1 -m-1 rounded-full hover:bg-white/10">
              <ArrowRight className={`w-5 h-5 ${isRtl ? '' : 'rotate-180'}`} />
            </button>
          ) : (
            <MessageCircleQuestion className="w-5 h-5" />
          )}
          <h2 className="font-display font-bold text-lg flex-1 truncate">
            {openQuestion
              ? (isRtl ? 'السؤال والردود' : 'Question & answers')
              : (isRtl ? 'سؤال زملاء' : 'Ask Colleagues')}
          </h2>
          <button onClick={onClose} aria-label={isRtl ? 'إغلاق' : 'Close'} className="p-1.5 rounded-full hover:bg-white/10">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        {!openQuestion ? (
          <>
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
              {loading && (
                <div className="flex justify-center py-10 text-on-surface-variant">
                  <Loader2 className="w-6 h-6 animate-spin" />
                </div>
              )}
              {!loading && questions.length === 0 && (
                <div className="text-center py-14 text-on-surface-variant text-sm">
                  {/* V55: Show error state with retry option if loading failed */}
                  {loadError ? (
                    <div className="space-y-3">
                      <p className="text-error">{loadError}</p>
                      <button
                        onClick={() => { setLoading(true); setLoadError(null); }}
                        className="text-sm text-primary font-medium underline"
                      >
                        {isRtl ? 'إعادة المحاولة' : 'Retry'}
                      </button>
                    </div>
                  ) : (
                    <p>{isRtl ? 'لا توجد أسئلة بعد، كن أول من يسأل!' : 'No questions yet — be the first to ask!'}</p>
                  )}
                </div>
              )}
              {questions.map(q => (
                <button
                  key={q.id}
                  onClick={() => setOpenQuestion(q)}
                  className="w-full text-start bg-surface-container-low border border-outline-variant/70 rounded-2xl p-4 hover:border-secondary/60 hover:shadow-soft transition-all"
                >
                  <p className="font-medium text-on-surface text-sm leading-snug line-clamp-2">{q.title}</p>
                  {q.body && <p className="text-xs text-on-surface-variant mt-1 line-clamp-2">{q.body}</p>}
                  <div className="flex items-center gap-3 mt-2 text-xs text-on-surface-variant">
                    <span className="flex items-center gap-1"><UserIcon className="w-3 h-3" />{q.authorName}</span>
                    <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{q.createdAt?.toDate ? timeAgo(q.createdAt.toDate().getTime(), isRtl) : ''}</span>
                    <span className="ms-auto font-bold text-primary">
                      {q.answersCount} {isRtl ? 'رد' : 'answers'}
                    </span>
                  </div>
                </button>
              ))}
            </div>

            {/* Ask box */}
            <div className="border-t border-outline-variant/70 p-3 shrink-0 bg-surface-container-lowest">
              {FREE_TIER_UNAVAILABLE.communityQA ? (
                <div className="w-full flex items-center justify-center gap-2 py-3 rounded-full text-sm font-medium text-on-surface-variant bg-surface-container-low text-center px-4">
                  {isRtl
                    ? 'نشر سؤال جديد غير متاح مؤقتًا — تقدر تتصفح الأسئلة الموجودة'
                    : 'Posting a new question is temporarily unavailable — you can still browse existing ones'}
                </div>
              ) : showAsk ? (
                <div className="space-y-2">
                  <input
                    value={newTitle}
                    onChange={e => setNewTitle(e.target.value)}
                    placeholder={isRtl ? 'اكتب سؤالك بإيجاز...' : 'Ask your question...'}
                    className="w-full bg-surface border border-outline-variant rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/15"
                  />
                  <textarea
                    value={newBody}
                    onChange={e => setNewBody(e.target.value)}
                    placeholder={isRtl ? 'تفاصيل إضافية (اختياري)' : 'Extra details (optional)'}
                    rows={2}
                    className="w-full bg-surface border border-outline-variant rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/15 resize-none"
                  />
                  <div className="flex gap-2">
                    <button onClick={() => setShowAsk(false)} className="flex-1 py-2.5 rounded-full text-sm font-medium text-on-surface-variant bg-surface-container-low">
                      {isRtl ? 'إلغاء' : 'Cancel'}
                    </button>
                    <button
                      onClick={handleAsk}
                      disabled={!newTitle.trim() || submitting}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-full text-sm font-medium bg-primary text-on-primary disabled:opacity-50"
                    >
                      {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      {isRtl ? 'نشر السؤال' : 'Post question'}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => (requireAuth() ? setShowAsk(true) : null)}
                  className="w-full flex items-center justify-center gap-2 py-3 rounded-full text-sm font-semibold bg-tertiary text-on-tertiary-container shadow-md"
                >
                  <MessageCircleQuestion className="w-4 h-4" />
                  {isRtl ? 'اسأل زملاءك سؤال جديد' : 'Ask your colleagues a question'}
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
              <div className="bg-surface-container-low border border-outline-variant/70 rounded-2xl p-4">
                <p className="font-bold text-on-surface text-base leading-snug">{openQuestion.title}</p>
                {openQuestion.body && <p className="text-sm text-on-surface-variant mt-1.5">{openQuestion.body}</p>}
                <div className="flex items-center gap-2 mt-2.5 text-xs text-on-surface-variant">
                  <UserIcon className="w-3 h-3" />{openQuestion.authorName}
                  <Clock className="w-3 h-3" />{openQuestion.createdAt?.toDate ? timeAgo(openQuestion.createdAt.toDate().getTime(), isRtl) : ''}
                </div>
              </div>

              {answers.length === 0 && (
                <p className="text-center text-xs text-on-surface-variant py-6">
                  {isRtl ? 'لا يوجد رد بعد، كن أول من يجاوب' : 'No answers yet — be the first to help'}
                </p>
              )}
              {answers.map(a => (
                <div key={a.id} className="flex gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-primary-container flex items-center justify-center shrink-0 text-on-primary-container text-xs font-semibold">
                    {a.authorName?.[0] || '?'}
                  </div>
                  <div className="flex-1 bg-surface-container-low rounded-2xl rounded-ss-sm px-3.5 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium text-on-surface">{a.authorName}</span>
                      {a.isVendor && <BadgeCheck className="w-3.5 h-3.5 text-secondary" />}
                    </div>
                    <p className="text-sm text-on-surface mt-0.5">{a.text}</p>
                  </div>
                </div>
              ))}
            </div>
            {FREE_TIER_UNAVAILABLE.communityQA ? (
              <div className="border-t border-outline-variant/70 p-3 shrink-0 bg-surface-container-lowest">
                <div className="w-full flex items-center justify-center gap-2 py-3 rounded-full text-sm font-medium text-on-surface-variant bg-surface-container-low text-center px-4">
                  {isRtl ? 'الرد غير متاح مؤقتًا' : 'Replying is temporarily unavailable'}
                </div>
              </div>
            ) : (
              <div className="border-t border-outline-variant/70 p-3 shrink-0 flex items-center gap-2 bg-surface-container-lowest">
                <input
                  value={newAnswer}
                  onChange={e => setNewAnswer(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleAnswer()}
                  placeholder={isRtl ? 'اكتب ردك...' : 'Write your answer...'}
                  className="flex-1 bg-surface border border-outline-variant rounded-full px-4 py-2.5 text-sm outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/15"
                />
                <button
                  onClick={handleAnswer}
                  disabled={!newAnswer.trim() || submitting}
                  className="w-10 h-10 rounded-full bg-primary text-on-primary flex items-center justify-center shrink-0 disabled:opacity-50"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className={`w-4 h-4 ${isRtl ? 'rotate-180' : ''}`} />}
                </button>
              </div>
            )}
          </>
        )}
      </motion.div>
    </div>
  );
}
