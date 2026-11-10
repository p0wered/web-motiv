import { Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Notice } from '../../components/ui.tsx';

/** Подложка документа внутри теневого дерева: страницы – на фоне карточки, без серой рамки. */
const BASE_CSS = `
  :host { display: block; }
  .docx-wrapper { background: transparent !important; padding: 0 !important; }
  .docx-wrapper > section.docx { margin: 0 auto 16px !important; box-shadow: 0 0 0 1px rgb(0 0 0 / 0.08) !important; }
`;

/**
 * Страницы – по разрывам, которые при сохранении оставил Word; у файлов из других редакторов их
 * нет, тогда раздел идёт одной длинной страницей. Встроенный в документ HTML не показываем.
 * Картинки – data:, а не blob:-адреса: те копились бы в памяти после закрытия.
 */
const OPTIONS = {
  ignoreFonts: true,
  breakPages: true,
  className: 'docx',
  ignoreLastRenderedPageBreak: false,
  renderAltChunks: false,
  useBase64URL: true,
};

/** Разобранный документ docx-preview – только то, что нужно для номеров страниц. */
interface ModelNode {
  type?: string;
  children?: ModelNode[];
  fieldRun?: boolean;
  charType?: string;
  text?: string;
}

/**
 * В колонтитуле лежит номер страницы, посчитанный Word при сохранении, – один на все страницы,
 * а свои страницы совпадают с Word не всегда. Поэтому поля PAGE и NUMPAGES не показываем вовсе.
 */
function hidePageFields(node: ModelNode, field = { code: '', result: false }) {
  for (const child of node.children ?? []) {
    if (child.type !== 'run') {
      hidePageFields(child, field);
    } else if (child.fieldRun) {
      for (const part of child.children ?? []) {
        if (part.type === 'instruction') field.code += part.text ?? '';
        if (part.type !== 'complexField') continue;
        if (part.charType === 'begin') field.code = '';
        field.result = part.charType === 'separate';
      }
    } else if (field.result && /^\s*(NUM)?PAGES?\b/i.test(field.code)) {
      child.children = [];
    }
  }
}

/** Наружу – только обычные ссылки и в новой вкладке; закладки документа ведёт обработчик клика. */
function tameLinks(root: ParentNode) {
  for (const link of root.querySelectorAll('a')) {
    const href = link.getAttribute('href') ?? '';
    if (href.startsWith('#')) continue;
    if (/^(https?|mailto):/i.test(href)) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    } else {
      link.removeAttribute('href');
    }
  }
}

/**
 * Просмотр DOCX в браузере (docx-preview, отдельный чанк). Документ рисуется в Shadow DOM: его
 * стили не задевают интерфейс, а сам он не видит страницу. Стили документа подключаются как
 * конструируемая таблица стилей, а не <style> – строгий CSP страницы не ослабляется.
 */
export function DocxView({ url }: { url: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const controller = new AbortController();
    const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    let observer: ResizeObserver | undefined;

    const followBookmark = (event: Event) => {
      const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
      if (!link) return;
      event.preventDefault();
      shadow.getElementById((link.getAttribute('href') ?? '').slice(1))?.scrollIntoView();
    };
    shadow.addEventListener('click', followBookmark);

    (async () => {
      const response = await fetch(url, { signal: controller.signal, credentials: 'same-origin' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.arrayBuffer();
      const { parseAsync, renderDocument } = await import('docx-preview');
      const document = (await parseAsync(data, OPTIONS)) as {
        parts?: { rootElement?: ModelNode }[];
      };
      for (const part of document.parts ?? []) {
        const root = part.rootElement;
        if (root?.type === 'header' || root?.type === 'footer') hidePageFields(root);
      }
      const nodes = await renderDocument(document, OPTIONS);
      if (controller.signal.aborted) return;

      const css = nodes
        .filter((node) => node.nodeName === 'STYLE')
        .map((node) => node.textContent ?? '')
        .join('\n');
      const base = new CSSStyleSheet();
      base.replaceSync(BASE_CSS);
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      shadow.adoptedStyleSheets = [sheet, base];
      shadow.replaceChildren(...nodes.filter((node) => node.nodeName !== 'STYLE'));
      tameLinks(shadow);

      // Сохранённый разрыв сразу за явным разрывом страницы docx-preview считает дважды – выходит
      // пустая страница. Убираем такие, если в документе есть что показать кроме них.
      const sections = [...shadow.querySelectorAll<HTMLElement>('section.docx')];
      const pages = sections.filter((section) => {
        const article = section.querySelector('article');
        return article?.textContent.trim() || article?.querySelector('img, svg, table');
      });
      if (pages.length > 0) {
        for (const section of sections) if (!pages.includes(section)) section.remove();
      } else {
        pages.push(...sections);
      }

      // Страница шире окна (телефон, узкое окно) – уменьшаем целиком, без прокрутки вбок.
      const wrapper = shadow.querySelector<HTMLElement>('.docx-wrapper');
      const pageWidth = Math.max(0, ...pages.map((page) => page.offsetWidth));
      observer = new ResizeObserver(() => {
        if (!wrapper || pageWidth === 0) return;
        wrapper.style.setProperty('zoom', String(Math.min(1, host.clientWidth / pageWidth)));
      });
      observer.observe(host);
      setState('ready');
    })().catch(() => {
      if (!controller.signal.aborted) setState('error');
    });

    return () => {
      controller.abort();
      observer?.disconnect();
      shadow.removeEventListener('click', followBookmark);
    };
  }, [url]);

  return (
    <div className="relative h-full overflow-auto rounded-xl bg-sunken p-2 sm:p-4">
      {state === 'loading' && (
        <p className="flex items-center gap-2 text-[13px] text-subtle">
          <Loader2 aria-hidden size={15} className="animate-spin" /> Открываем документ…
        </p>
      )}
      {state === 'error' && (
        <Notice tone="error">Документ не удалось показать – скачайте его.</Notice>
      )}
      <div ref={hostRef} />
    </div>
  );
}
