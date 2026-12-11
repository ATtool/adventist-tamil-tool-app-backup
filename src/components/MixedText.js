import React, { createContext, forwardRef, useContext, useMemo } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useSettings } from '../context/SettingsContext';
import { useFontRole } from '../theme/FontRoleContext';
import { getTamilFont, getEnglishFont, parseTextStyle, resolveFace } from '../theme/fontUtils';

// English renders 2px smaller than the surrounding Tamil text.
const ENGLISH_SIZE_DELTA = -2;
const ENGLISH_MIN_SIZE = 9;

const inferRole = (flat, typography) => {
  const size = typeof flat.fontSize === 'number' ? flat.fontSize : 0;
  const h1 = typography?.h1?.fontSize ?? 25;
  const h2 = typography?.h2?.fontSize ?? 21;
  const family = flat.fontFamily;

  if (family === 'Tamil008') return size >= h2 ? 'heading' : 'subheading';
  if (family === 'Tamil003') return size >= h1 ? 'heading' : 'body';
  if (size >= h1) return 'heading';
  if (size >= h2) return 'subheading';
  return 'body';
};

// Fast charCode classification (avoids per-character RegExp overhead).
const classifyCode = (code) => {
  if (code >= 0x0b80 && code <= 0x0bff) return 'ta';
  if (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57)
  ) {
    return 'en';
  }
  return 'n';
};

// Inspect a string in one pass to detect single-script fast paths.
const scanStringScripts = (str) => {
  let hasTa = false;
  let hasEn = false;
  let hasContent = false;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (!hasContent && code > 32) hasContent = true;
    if (code >= 0x0b80 && code <= 0x0bff) {
      hasTa = true;
      if (hasEn) break;
    } else if (
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      (code >= 48 && code <= 57)
    ) {
      hasEn = true;
      if (hasTa) break;
    }
  }
  return { hasTa, hasEn, hasContent };
};

/**
 * Splits a string into consecutive { type: 'ta' | 'en' | 'n', text } runs.
 * Neutral characters (spaces, punctuation, symbols, digits of other scripts)
 * attach to the run they sit inside so words are never torn apart.
 */
export function splitTextRuns(str) {
  if (typeof str !== 'string' || str.length === 0) return null;

  const runs = [];
  let pending = '';
  let i = 0;
  const len = str.length;

  while (i < len) {
    const type = classifyCode(str.charCodeAt(i));
    let j = i + 1;
    while (j < len && classifyCode(str.charCodeAt(j)) === type) j++;
    const seg = str.slice(i, j);
    i = j;

    if (type === 'n') {
      pending += seg;
      continue;
    }

    const last = runs[runs.length - 1];
    if (!last) {
      runs.push({ type, text: pending + seg });
    } else if (last.type === type) {
      last.text += pending + seg;
    } else {
      last.text += pending;
      runs.push({ type, text: seg });
    }
    pending = '';
  }

  if (pending) {
    if (runs.length > 0) runs[runs.length - 1].text += pending;
    else runs.push({ type: 'n', text: pending });
  }
  return runs;
}

const BaseFontSizeContext = createContext(null);

const flattenChildren = (children, out = []) => {
  React.Children.forEach(children, (child) => {
    if (child === null || child === undefined || typeof child === 'boolean') return;
    if (typeof child === 'string' || typeof child === 'number') {
      out.push(String(child));
      return;
    }
    if (Array.isArray(child)) {
      flattenChildren(child, out);
      return;
    }
    out.push(child);
  });
  return out;
};

const MixedText = forwardRef(({ children, style, fontRole, ...rest }, ref) => {
  const inheritedFontSize = useContext(BaseFontSizeContext);
  const contextRole = useFontRole();
  const settings = useSettings();

  const flat = useMemo(() => (style ? StyleSheet.flatten(style) || {} : {}), [style]);

  const isSinglePlainText = typeof children === 'string' || typeof children === 'number';
  const singleStr = isSinglePlainText ? String(children) : null;
  const parts = useMemo(
    () => (singleStr !== null ? null : flattenChildren(children)),
    [children, singleStr]
  );

  const baseFontSize =
    typeof flat.fontSize === 'number' ? flat.fontSize : inheritedFontSize;

  const role = fontRole || contextRole || inferRole(flat, settings?.typography);
  const resolved =
    settings?.resolvedFonts?.categories?.[role] ||
    settings?.resolvedFonts?.categories?.body;

  const tamilFont = resolved?.tamil || getTamilFont('tamil003');
  const englishFont = resolved?.english || getEnglishFont('tinos');
  const parsedStyle = parseTextStyle(resolved?.textStyle || 'auto');

  const tamilBold = parsedStyle ? parsedStyle.bold : false;
  const tamilItalic = parsedStyle ? parsedStyle.italic : false;
  const englishBold = parsedStyle ? parsedStyle.bold : true;
  const englishItalic = parsedStyle ? parsedStyle.italic : false;

  const tamilFace = resolveFace(tamilFont, tamilBold, tamilItalic);
  const englishFace = resolveFace(englishFont, englishBold, englishItalic);

  // Fast path for single-script plain strings (avoids nested <Text> & Context).
  if (singleStr !== null) {
    if (singleStr.length === 0) {
      return (
        <Text ref={ref} style={style} {...rest}>
          {children}
        </Text>
      );
    }

    const { hasTa, hasEn, hasContent } = scanStringScripts(singleStr);
    if (!hasContent) {
      return (
        <Text ref={ref} style={style} {...rest}>
          {children}
        </Text>
      );
    }

    if (!hasEn) {
      const singleStyle = {
        fontFamily: tamilFace.family,
        fontWeight: tamilFace.syntheticBold ? 'bold' : 'normal',
        fontStyle: tamilFace.syntheticItalic ? 'italic' : 'normal',
      };
      if (flat.includeFontPadding === false) singleStyle.includeFontPadding = false;
      return (
        <Text ref={ref} style={[style, singleStyle]} {...rest}>
          {singleStr}
        </Text>
      );
    }

    if (!hasTa) {
      const singleStyle = {
        fontFamily: englishFace.family,
        fontWeight: englishFace.syntheticBold ? 'bold' : 'normal',
        fontStyle: englishFace.syntheticItalic ? 'italic' : 'normal',
      };
      if (typeof baseFontSize === 'number') {
        singleStyle.fontSize = Math.max(ENGLISH_MIN_SIZE, baseFontSize + ENGLISH_SIZE_DELTA);
      }
      if (flat.includeFontPadding === false) singleStyle.includeFontPadding = false;
      return (
        <Text ref={ref} style={[style, singleStyle]} {...rest}>
          {singleStr}
        </Text>
      );
    }
  }

  const safeParts = parts || [];

  const hasRenderableText = safeParts.some(
    (part) => typeof part === 'string' && part.trim().length > 0
  );

  const runProps = {};
  if (rest.allowFontScaling !== undefined) runProps.allowFontScaling = rest.allowFontScaling;
  if (rest.selectable !== undefined) runProps.selectable = rest.selectable;
  if (rest.maxFontSizeMultiplier !== undefined) runProps.maxFontSizeMultiplier = rest.maxFontSizeMultiplier;

  const renderRuns = (str, keyPrefix) => {
    const runs = splitTextRuns(str);
    if (!runs) return str;

    return runs.map((run, index) => {
      if (run.type === 'en') {
        const runStyle = {
          fontFamily: englishFace.family,
          fontWeight: englishFace.syntheticBold ? 'bold' : 'normal',
          fontStyle: englishFace.syntheticItalic ? 'italic' : 'normal',
        };
        if (typeof baseFontSize === 'number') {
          runStyle.fontSize = Math.max(ENGLISH_MIN_SIZE, baseFontSize + ENGLISH_SIZE_DELTA);
        }
        if (flat.includeFontPadding === false) runStyle.includeFontPadding = false;
        return (
          <Text key={`${keyPrefix}en${index}`} style={runStyle} {...runProps}>
            {run.text}
          </Text>
        );
      }

      const runStyle = {
        fontFamily: tamilFace.family,
        fontWeight: tamilFace.syntheticBold ? 'bold' : 'normal',
        fontStyle: tamilFace.syntheticItalic ? 'italic' : 'normal',
      };
      if (flat.includeFontPadding === false) runStyle.includeFontPadding = false;
      return (
        <Text key={`${keyPrefix}ta${index}`} style={runStyle} {...runProps}>
          {run.text}
        </Text>
      );
    });
  };

  const content = hasRenderableText
    ? safeParts.map((part, index) => {
        if (typeof part !== 'string') {
          return <React.Fragment key={`el${index}`}>{part}</React.Fragment>;
        }
        return <React.Fragment key={`s${index}`}>{renderRuns(part, `s${index}`)}</React.Fragment>;
      })
    : children;

  return (
    <BaseFontSizeContext.Provider value={baseFontSize}>
      <Text ref={ref} style={style} {...rest}>
        {content}
      </Text>
    </BaseFontSizeContext.Provider>
  );
});

export default MixedText;
