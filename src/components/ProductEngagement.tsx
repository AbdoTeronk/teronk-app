import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Heart, MessageCircle, Send, Reply, Trash2, Pencil, X, Check } from 'lucide-react';
import type { Product, Comment } from '../types';
import type { UserData } from '../types';
import { dataService } from '../lib/data-service';
import { isSafeMediaUrl } from '../lib/url-safety';

interface Props {
  lang: 'ar' | 'en';
  product: Product;
  currentUser?: UserData | null;
  onToggleLike?: (productId: string, isLiking: boolean) => void;
  onAddComment?: (productId: string, text: string) => void;
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export default function ProductEngagement({ lang, product, currentUser, onToggleLike, onAddComment, showToast }: Props) {
  const isRtl = lang === 'ar';
  const [commentText, setCommentText] = useState('');

  // V56: the listing owner can reply to (or delete) any comment on their
  // own product. `replyingToId` tracks which comment currently has its
  // reply box open; `busyCommentId` disables actions on a comment while
  // its Cloud Function call is in flight (prevents double-submits).
  const isOwner = !!currentUser && currentUser.uid === product.ownerId;
  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [busyCommentId, setBusyCommentId] = useState<string | null>(null);

  const handleSendReply = async (commentId: string) => {
    if (!replyText.trim() || busyCommentId) return;
    setBusyCommentId(commentId);
    try {
      await dataService.replyToComment(product.id, commentId, replyText.trim());
      setReplyText('');
      setReplyingToId(null);
    } catch (err) {
      showToast?.(err instanceof Error ? err.message : (isRtl ? 'تعذّر إرسال الرد' : 'Failed to send reply'), 'error');
    } finally {
      setBusyCommentId(null);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (busyCommentId) return;
    setBusyCommentId(commentId);
    try {
      await dataService.ownerDeleteComment(product.id, commentId);
    } catch (err) {
      showToast?.(err instanceof Error ? err.message : (isRtl ? 'تعذّر حذف التعليق' : 'Failed to delete comment'), 'error');
    } finally {
      setBusyCommentId(null);
    }
  };

  // NEW: comment author edits/deletes their OWN comment (separate from
  // the owner-only controls above — this is the commenter, not the
  // product owner). editingId tracks which comment has its edit box
  // open; editText holds the draft text.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');

  const handleSaveEdit = async (commentId: string) => {
    if (!editText.trim() || busyCommentId) return;
    setBusyCommentId(commentId);
    try {
      await dataService.editComment(product.id, commentId, editText.trim());
      setEditingId(null);
      setEditText('');
    } catch (err) {
      showToast?.(err instanceof Error ? err.message : (isRtl ? 'تعذّر حفظ التعديل' : 'Failed to save edit'), 'error');
    } finally {
      setBusyCommentId(null);
    }
  };

  const handleDeleteOwnComment = async (commentId: string) => {
    if (busyCommentId) return;
    setBusyCommentId(commentId);
    try {
      await dataService.deleteOwnComment(product.id, commentId);
    } catch (err) {
      showToast?.(err instanceof Error ? err.message : (isRtl ? 'تعذّر حذف التعليق' : 'Failed to delete comment'), 'error');
    } finally {
      setBusyCommentId(null);
    }
  };

  const likedBy = product.likedBy || [];
  const isLiked = currentUser ? likedBy.includes(currentUser.uid ?? '') : false;
  const likeCount = product.likes || 0;

  // V22 Phase 2: comments live exclusively in the
  // `products/{id}/comments/{commentId}` subcollection. The legacy
  // `product.comments` embedded array is no longer rendered (V21-BACKEND
  // Phase 2 stopped writing it; V22-FRONTEND Phase 2 removed all client
  // reads). Subscribe live so new comments from other users appear in
  // real time without re-fetching the parent product doc.
  const [subComments, setSubComments] = useState<Comment[]>([]);
  useEffect(() => {
    if (!product.id) return;
    const unsub = dataService.subscribeToComments(product.id, setSubComments);
    return unsub;
  }, [product.id]);

  // V22 Phase 2: comment COUNT comes from the server-maintained
  // `commentCount` field on the product doc (added by V21-BACKEND Phase 2,
  // incremented atomically by the onProductCommentAdded trigger). The
  // local `subComments.length` only reflects the 100 newest entries the
  // subscription has loaded — for a viral listing with thousands of
  // comments, `commentCount` is the authoritative number to display.
  // `commentCount` is not yet on the Product type (types.ts is owned by
  // V22-BACKEND) — cast through a structural extension as the moderation
  // fields are accessed elsewhere.
  const commentCount = product.commentCount ?? 0;

  const handleLike = () => {
    if (currentUser && onToggleLike) onToggleLike(product.id, !isLiked);
  };

  const handleAddComment = () => {
    if (!commentText.trim() || !currentUser || !onAddComment) return;
    onAddComment(product.id, commentText.trim());
    setCommentText('');
  };

  return (
    <div className="bg-surface-container-lowest rounded-2xl p-6 border border-outline-variant/35 shadow-sm space-y-5">
      <div className="flex items-center gap-3 pb-4 border-b border-outline-variant/30">
        <motion.button
          onClick={handleLike}
          whileTap={{ scale: 0.85 }}
          aria-label={isRtl ? 'أضف إلى المفضلة' : 'Add to favorites'}
          aria-pressed={isLiked}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-full border-2 text-sm font-medium transition-all ${
            isLiked ? 'border-[var(--color-sponsored-light)] bg-[var(--color-sponsored-bg)]/10 text-[var(--color-sponsored-light)]' : 'border-outline-variant bg-surface text-on-surface-variant hover:border-[var(--color-sponsored-light)] hover:text-[var(--color-sponsored-light)]'
          }`}
        >
          <motion.span animate={isLiked ? { scale: [1, 1.4, 1] } : {}} transition={{ duration: 0.3 }}>
            <Heart className={`w-5 h-5 ${isLiked ? 'fill-[var(--color-sponsored-light)] text-[var(--color-sponsored-light)]' : ''}`} />
          </motion.span>
          <span>{likeCount}</span>
          <span className="text-xs">{isRtl ? 'إعجاب' : 'Likes'}</span>
        </motion.button>
        <div className="flex-1" />
        <span className="text-xs text-on-surface-variant flex items-center gap-1">
          <MessageCircle className="w-4 h-4" />
          {commentCount} {isRtl ? 'تعليقات' : 'Comments'}
        </span>
      </div>

      <div className="space-y-3">
        <h3 className="font-sans font-bold text-base text-primary flex items-center gap-2">
          <MessageCircle className="w-4 h-4" />
          {isRtl ? 'التعليقات' : 'Comments'}
        </h3>
        {subComments.length === 0 ? (
          <p className="text-xs text-on-surface-variant text-center py-4">
            {isRtl ? 'لا توجد تعليقات بعد — كن أول من يعلّق! 💬' : 'No comments yet — be the first! 💬'}
          </p>
        ) : (
          <div className="space-y-3 max-h-72 overflow-y-auto">
            <AnimatePresence>
              {subComments.map((c) => (
                <motion.div key={c.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex gap-3">
                  <div className="w-9 h-9 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center text-xs font-semibold shrink-0 overflow-hidden">
                    {c.avatar && isSafeMediaUrl(c.avatar) ? <img src={c.avatar} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" loading="lazy" decoding="async" /> : (c.name?.[0] || '؟')}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="bg-surface-container-low rounded-xl p-3">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-medium text-on-surface">{c.name}</span>
                        <span className="text-3xs text-outline">
                          {c.date}
                          {c.editedAt && ` · ${isRtl ? 'معدّل' : 'edited'}`}
                        </span>
                      </div>
                      {editingId === c.id ? (
                        <div className="flex gap-2 mt-1">
                          <input
                            autoFocus
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && handleSaveEdit(c.id)}
                            className="flex-1 bg-surface border border-outline-variant rounded-full px-3 py-1.5 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
                          />
                          <button
                            onClick={() => handleSaveEdit(c.id)}
                            disabled={!editText.trim() || busyCommentId === c.id}
                            aria-label={isRtl ? 'حفظ' : 'Save'}
                            className="w-8 h-8 rounded-full bg-primary text-on-primary flex items-center justify-center disabled:opacity-40 shrink-0"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => { setEditingId(null); setEditText(''); }}
                            aria-label={isRtl ? 'إلغاء' : 'Cancel'}
                            className="w-8 h-8 rounded-full bg-surface-container text-on-surface-variant flex items-center justify-center shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <p className="text-xs text-on-surface-variant leading-relaxed">{c.text}</p>
                      )}
                    </div>

                    {/* NEW: comment author's own edit/delete controls —
                        separate from the owner-only block below, only
                        appears when the viewer is the comment's author. */}
                    {currentUser?.uid === c.uid && editingId !== c.id && (
                      <div className="flex items-center gap-3 mt-1 ps-1">
                        <button
                          onClick={() => { setEditingId(c.id); setEditText(c.text); }}
                          className="flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                        >
                          <Pencil className="w-3 h-3" />
                          {isRtl ? 'تعديل' : 'Edit'}
                        </button>
                        <button
                          onClick={() => handleDeleteOwnComment(c.id)}
                          disabled={busyCommentId === c.id}
                          className="flex items-center gap-1 text-xs font-semibold text-error hover:underline disabled:opacity-40"
                        >
                          <Trash2 className="w-3 h-3" />
                          {isRtl ? 'حذف' : 'Delete'}
                        </button>
                      </div>
                    )}

                    {/* V56: product owner's reply, once posted */}
                    {c.ownerReply && (
                      <div className="mt-2 ms-4 bg-primary-container/25 border border-primary/20 rounded-xl p-2.5">
                        <div className="flex items-center justify-between mb-0.5">
                          <span className="text-xs font-medium text-primary">{isRtl ? 'صاحب الإعلان' : 'Owner'}</span>
                          <span className="text-3xs text-outline">{c.ownerReply.date}</span>
                        </div>
                        <p className="text-xs text-on-surface-variant leading-relaxed">{c.ownerReply.text}</p>
                      </div>
                    )}

                    {/* V56: owner-only reply/delete controls */}
                    {isOwner && (
                      <div className="flex items-center gap-3 mt-1 ps-1">
                        {!c.ownerReply && (
                          <button
                            onClick={() => { setReplyingToId(replyingToId === c.id ? null : c.id); setReplyText(''); }}
                            className="flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                          >
                            <Reply className="w-3 h-3" />
                            {isRtl ? 'رد' : 'Reply'}
                          </button>
                        )}
                        <button
                          onClick={() => handleDeleteComment(c.id)}
                          disabled={busyCommentId === c.id}
                          className="flex items-center gap-1 text-xs font-semibold text-error hover:underline disabled:opacity-40"
                        >
                          <Trash2 className="w-3 h-3" />
                          {isRtl ? 'حذف' : 'Delete'}
                        </button>
                      </div>
                    )}

                    {isOwner && replyingToId === c.id && (
                      <div className="flex gap-2 mt-2">
                        <input
                          autoFocus
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && handleSendReply(c.id)}
                          placeholder={isRtl ? 'اكتب ردّك...' : 'Write a reply...'}
                          className="flex-1 bg-surface-container-low border border-outline-variant rounded-full px-3 py-1.5 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
                        />
                        <button
                          onClick={() => handleSendReply(c.id)}
                          disabled={!replyText.trim() || busyCommentId === c.id}
                          className="w-8 h-8 rounded-full bg-primary text-on-primary flex items-center justify-center disabled:opacity-40 shrink-0"
                        >
                          <Send className={`w-3.5 h-3.5 ${isRtl ? 'rotate-180' : ''}`} />
                        </button>
                      </div>
                    )}
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>

      {currentUser ? (
        <div className="flex gap-2 pt-2 border-t border-outline-variant/30">
          <div className="w-9 h-9 rounded-full bg-primary text-on-primary flex items-center justify-center text-xs font-semibold shrink-0 overflow-hidden">
            {currentUser.avatar && isSafeMediaUrl(currentUser.avatar) ? <img src={currentUser.avatar} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" loading="lazy" decoding="async" /> : (currentUser.name?.[0] || '؟')}
          </div>
          <input
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAddComment()}
            placeholder={isRtl ? 'اكتب تعليقاً...' : 'Write a comment...'}
            className="flex-1 bg-surface-container-low border border-outline-variant rounded-full px-4 py-2 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
          />
          <motion.button
            onClick={handleAddComment}
            whileTap={{ scale: 0.9 }}
            disabled={!commentText.trim()}
            // V62 A11Y FIX: axe-core "button-name" — icon-only <Send> button
            // needs an accessible name. Without it, screen readers announce
            // "button" with no context, failing WCAG 4.1.2 (Name, Role,
            // Value) at the critical severity level.
            aria-label={isRtl ? 'إرسال التعليق' : 'Send comment'}
            className="w-9 h-9 rounded-full bg-primary text-on-primary flex items-center justify-center disabled:opacity-40 shrink-0"
          >
            <Send className={`w-4 h-4 ${isRtl ? 'rotate-180' : ''}`} aria-hidden="true" />
          </motion.button>
        </div>
      ) : (
        <p className="text-xs text-on-surface-variant text-center pt-2 border-t border-outline-variant/30">
          {isRtl ? 'سجّل دخولك للتعليق والإعجاب' : 'Log in to like & comment'}
        </p>
      )}
    </div>
  );
}
