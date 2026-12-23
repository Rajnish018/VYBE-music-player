import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

function HomeShelf({
  id,
  title,
  subtitle,
  actionLabel,
  onAction,
  className = '',
  listClassName = 'jump-back-list',
  children,
}) {
  const scrollerRef = useRef(null);
  const [scrollState, setScrollState] = useState({ canPrev: false, canNext: false });

  const updateScrollState = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setScrollState({
      canPrev: el.scrollLeft > 4,
      canNext: maxScroll - el.scrollLeft > 4,
    });
  }, []);

  useEffect(() => {
    updateScrollState();
    const el = scrollerRef.current;
    if (!el) return undefined;

    const handleResize = () => updateScrollState();
    window.addEventListener('resize', handleResize);

    let observer;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(handleResize);
      observer.observe(el);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      observer?.disconnect();
    };
  }, [updateScrollState, children]);

  const scrollByPage = (direction) => {
    const el = scrollerRef.current;
    if (!el) return;
    const step = Math.max(240, Math.floor(el.clientWidth * 0.78));
    el.scrollBy({
      left: direction * step,
      behavior: 'smooth',
    });
  };

  return (
    <section
      className={['home-shelf', className].filter(Boolean).join(' ')}
      aria-labelledby={id}
    >
      <div className="home-shelf-header">
        <div className="home-shelf-title-wrap">
          <h2 id={id}>{title}</h2>
          {subtitle ? <p className="home-shelf-subtitle">{subtitle}</p> : null}
        </div>

        <div className="home-shelf-controls">
          {(scrollState.canPrev || scrollState.canNext) ? (
            <div className="home-shelf-arrows" aria-hidden="false">
              <button
                type="button"
                className="home-shelf-arrow"
                aria-label={`Scroll ${title} left`}
                disabled={!scrollState.canPrev}
                onClick={() => scrollByPage(-1)}
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                className="home-shelf-arrow"
                aria-label={`Scroll ${title} right`}
                disabled={!scrollState.canNext}
                onClick={() => scrollByPage(1)}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          ) : null}

          {actionLabel && typeof onAction === 'function' ? (
            <button
              type="button"
              className="home-shelf-action"
              onClick={onAction}
            >
              {actionLabel}
            </button>
          ) : null}
        </div>
      </div>

      <div
        ref={scrollerRef}
        className={['home-shelf-track', listClassName].filter(Boolean).join(' ')}
        onScroll={updateScrollState}
      >
        {children}
      </div>
    </section>
  );
}

export default HomeShelf;
