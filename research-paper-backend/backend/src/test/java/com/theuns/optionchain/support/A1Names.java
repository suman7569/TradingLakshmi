package com.theuns.optionchain.support;

import java.lang.reflect.Field;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * CLAUDE.md A1 name rules for tests: names that would mean Kite/Gemini keys or tokens, prompts,
 * journal entries or market data. The backend's OWN tokens (accessToken/refreshToken of our JWT
 * pair) are allowed by API_CONTRACTS 1 and are not listed.
 */
public final class A1Names {

  /** Matched against the name lower-cased with separators removed. */
  private static final Pattern FORBIDDEN =
      Pattern.compile(
          "kite|gemini|apisecret|apikey|enctoken|requesttoken|instrumenttoken|tradingsymbol"
              + "|openinterest|marketdata|ohlc|quote|prompt|journal|^ltp$|^oi$|oichange|lastprice");

  private A1Names() {}

  public static boolean isForbidden(String name) {
    return FORBIDDEN.matcher(name.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "")).find();
  }

  /** Forbidden member names reachable from a DTO type (records, fields, generics), as paths. */
  public static List<String> violationsIn(Type type) {
    List<String> out = new ArrayList<>();
    walk(type, type.getTypeName(), out, new HashSet<>(), 0);
    return out;
  }

  private static void walk(Type type, String path, List<String> out, Set<Type> seen, int depth) {
    if (depth > 6 || !seen.add(type)) {
      return;
    }
    if (type instanceof ParameterizedType p) {
      walk(p.getRawType(), path, out, seen, depth);
      for (Type arg : p.getActualTypeArguments()) {
        walk(arg, path + "<>", out, seen, depth + 1);
      }
      return;
    }
    if (!(type instanceof Class<?> c)
        || c.isPrimitive()
        || c.getName().startsWith("java.")
        || c.getName().startsWith("jakarta.")
        || c.getName().startsWith("org.springframework.")) {
      return;
    }
    if (c.isArray()) {
      walk(c.getComponentType(), path + "[]", out, seen, depth + 1);
      return;
    }
    if (c.isRecord()) {
      for (RecordComponent rc : c.getRecordComponents()) {
        check(rc.getName(), path, out);
        walk(rc.getGenericType(), path + "." + rc.getName(), out, seen, depth + 1);
      }
      return;
    }
    for (Field f : c.getDeclaredFields()) {
      if (!java.lang.reflect.Modifier.isStatic(f.getModifiers())) {
        check(f.getName(), path, out);
        walk(f.getGenericType(), path + "." + f.getName(), out, seen, depth + 1);
      }
    }
  }

  private static void check(String name, String path, List<String> out) {
    if (isForbidden(name)) {
      out.add(path + "." + name);
    }
  }
}
