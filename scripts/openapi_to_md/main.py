#!/usr/bin/env python3
"""Render an OpenAPI 3.0 / 3.1 or Swagger 2.0 spec as Markdown.

Usage:
    python scripts/openapi_to_md.py <spec.json|spec.yaml> [-o out.md]

Endpoints are grouped by their first tag, in spec order, and every $ref is
resolved inline. Unresolved $refs are marked in the output, listed in a
Warnings section and on stderr, and make the script exit with code 1.

Requires Python 3.13+: http.HTTPStatus switched to RFC 9110 reason phrases in
3.13, so older versions would render some status headings differently.
"""

import argparse
import json
import re
import sys
from dataclasses import dataclass, field
from http import HTTPStatus
from pathlib import Path

if sys.version_info < (3, 13):
    sys.exit("error: Python 3.13+ is required (HTTP status phrases changed in 3.13)")

HTTP_METHODS = ("get", "put", "post", "delete", "options", "head", "patch", "trace")

BODY = "(body)"
LINK_PLACEHOLDER = "\x00LINK:{}\x00"


# ---------------------------------------------------------------------------
# Loading and Swagger 2.0 normalization
# ---------------------------------------------------------------------------

def load_spec(path: Path):
    text = path.read_text(encoding="utf-8")
    if path.suffix.lower() == ".json":
        return json.loads(text)
    import yaml  # only needed for YAML specs

    return yaml.safe_load(text)


SWAGGER_REF_PREFIXES = {
    "#/definitions/": "#/components/schemas/",
    "#/parameters/": "#/components/parameters/",
    "#/responses/": "#/components/responses/",
}

SWAGGER_SCHEMA_KEYS = (
    "type", "format", "items", "enum", "default", "minimum", "maximum", "exclusiveMinimum",
    "exclusiveMaximum", "minLength", "maxLength", "pattern", "minItems", "maxItems",
    "uniqueItems", "multipleOf",
)


def _rewrite_swagger_refs(node):
    if isinstance(node, list):
        return [_rewrite_swagger_refs(x) for x in node]
    if not isinstance(node, dict):
        return node
    out = {}
    for key, value in node.items():
        if key == "$ref" and isinstance(value, str):
            for old, new in SWAGGER_REF_PREFIXES.items():
                if value.startswith(old):
                    value = new + value[len(old):]
                    break
            out[key] = value
        else:
            out[key] = _rewrite_swagger_refs(value)
    return out


def _swagger_simple_schema(obj):
    schema = {k: obj[k] for k in SWAGGER_SCHEMA_KEYS if k in obj}
    if schema.get("type") == "file":
        schema = {"type": "string", "format": "binary"}
    return schema


def _swagger_param(param):
    out = {k: param[k] for k in ("name", "in", "description", "required", "deprecated") if k in param}
    out["schema"] = _swagger_simple_schema(param)
    return out


def _swagger_response(resp, produces):
    if "$ref" in resp:
        return resp
    out = {"description": resp.get("description", "")}
    if "headers" in resp:
        out["headers"] = {
            name: {"description": h.get("description", ""), "schema": _swagger_simple_schema(h)}
            for name, h in resp["headers"].items()
        }
    if "schema" in resp:
        out["content"] = {ct: {"schema": resp["schema"]} for ct in produces}
    return out


def swagger2_to_oas3(raw):
    """Convert a Swagger 2.0 document to the OpenAPI 3 shape this script renders."""
    spec = _rewrite_swagger_refs(raw)
    global_consumes = spec.get("consumes") or ["application/json"]
    global_produces = spec.get("produces") or ["application/json"]
    raw_params = spec.get("parameters", {})

    def inline_param(param):
        ref = param.get("$ref", "")
        prefix = "#/components/parameters/"
        if ref.startswith(prefix) and ref[len(prefix):] in raw_params:
            return raw_params[ref[len(prefix):]]
        return param

    out = {key: spec[key] for key in ("info", "tags", "security") if key in spec}
    if "host" in spec:
        out["servers"] = [
            {"url": f"{scheme}://{spec['host']}{spec.get('basePath', '')}"}
            for scheme in spec.get("schemes") or ["https"]
        ]
    elif "basePath" in spec:
        out["servers"] = [{"url": spec["basePath"]}]

    schemes = {}
    for name, sd in spec.get("securityDefinitions", {}).items():
        if sd.get("type") == "basic":
            schemes[name] = {"type": "http", "scheme": "basic", "description": sd.get("description", "")}
        else:
            schemes[name] = dict(sd)
    out["components"] = {
        "schemas": spec.get("definitions", {}),
        "parameters": {
            name: _swagger_param(p) for name, p in raw_params.items() if p.get("in") not in ("body", "formData")
        },
        "responses": {
            name: _swagger_response(r, global_produces) for name, r in spec.get("responses", {}).items()
        },
        "securitySchemes": schemes,
    }

    paths = {}
    for path, item in spec.get("paths", {}).items():
        new_item = {}
        path_params = [inline_param(p) for p in item.get("parameters", [])]
        for method, op in item.items():
            if method not in HTTP_METHODS:
                continue
            consumes = op.get("consumes") or global_consumes
            produces = op.get("produces") or global_produces
            merged = {}
            for p in path_params + [inline_param(p) for p in op.get("parameters", [])]:
                merged[(p.get("name"), p.get("in"), p.get("$ref"))] = p

            new_op = {k: v for k, v in op.items() if k not in ("parameters", "responses", "consumes", "produces")}
            params, form = [], []
            for p in merged.values():
                if "$ref" in p:
                    params.append(p)
                elif p.get("in") == "body":
                    new_op["requestBody"] = {
                        "description": p.get("description", ""),
                        "required": p.get("required", False),
                        "content": {ct: {"schema": p.get("schema", {})} for ct in consumes},
                    }
                elif p.get("in") == "formData":
                    form.append(p)
                else:
                    params.append(_swagger_param(p))
            if form:
                multipart = "multipart/form-data" in consumes or any(p.get("type") == "file" for p in form)
                ct = "multipart/form-data" if multipart else "application/x-www-form-urlencoded"
                schema = {"type": "object", "properties": {}}
                for p in form:
                    prop = _swagger_simple_schema(p)
                    if "description" in p:
                        prop["description"] = p["description"]
                    schema["properties"][p["name"]] = prop
                required = [p["name"] for p in form if p.get("required")]
                if required:
                    schema["required"] = required
                new_op["requestBody"] = {"required": bool(required), "content": {ct: {"schema": schema}}}
            if params:
                new_op["parameters"] = params
            new_op["responses"] = {
                str(code): _swagger_response(r, produces) for code, r in op.get("responses", {}).items()
            }
            new_item[method] = new_op
        paths[path] = new_item
    out["paths"] = paths
    return out


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

def status_title(code):
    try:
        return f"{code} {HTTPStatus(int(code)).phrase}"
    except ValueError:  # `default`, `2XX`, or a code HTTPStatus doesn't define
        return code


def ref_name(ref):
    return ref.rsplit("/", 1)[-1]


def fmt_value(value):
    if isinstance(value, str):
        return value if value else '""'
    return json.dumps(value, sort_keys=True, ensure_ascii=False, default=str)


def fmt_number(value):
    return json.dumps(value, default=str)


def cell(text):
    return str(text).replace("|", "\\|").replace("\r\n", "\n").replace("\n", "<br>")


def table(header, rows):
    lines = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    lines += ["| " + " | ".join(cell(c) for c in row) + " |" for row in rows]
    return lines + [""]


def join_sentences(parts):
    parts = [p.strip().rstrip(".") for p in parts if p and p.strip()]
    return ". ".join(parts)


def is_null_schema(schema):
    return isinstance(schema, dict) and "$ref" not in schema and schema.get("type") in ("null", ["null"])


def schema_types(schema):
    t = schema.get("type")
    if isinstance(t, list):
        return [x for x in t if x != "null"], "null" in t
    return ([t] if t else []), False


def range_text(lo, hi):
    if lo is None and hi is None:
        return None
    return f"{'' if lo is None else lo}..{'' if hi is None else hi}"


class Slugger:
    """GitHub-style heading anchors, including the -1, -2 suffixes for duplicates."""

    def __init__(self):
        self.seen = {}

    def slug(self, text):
        base = re.sub(r"[^\w\- ]", "", text.lower()).replace(" ", "-")
        count = self.seen.get(base, 0)
        self.seen[base] = count + 1
        return base if count == 0 else f"{base}-{count}"


@dataclass
class Resolved:
    schema: dict
    name: str | None = None
    refs: tuple = ()
    unresolved: str | None = None
    recursive: bool = False
    nullable: bool = False
    all_of: list | None = None


@dataclass
class Block:
    rows: list = field(default_factory=list)
    enums: list = field(default_factory=list)
    variants: list = field(default_factory=list)


# ---------------------------------------------------------------------------
# Renderer
# ---------------------------------------------------------------------------

class Renderer:
    def __init__(self, spec, version_label):
        self.spec = spec
        self.version_label = version_label
        self.warnings = []
        self.slugger = Slugger()
        self.lines = []

    # -- references ---------------------------------------------------------

    def warn(self, ref, where):
        if (ref, where) not in self.warnings:
            self.warnings.append((ref, where))

    def lookup(self, ref):
        if not isinstance(ref, str) or not ref.startswith("#/"):
            return None
        node = self.spec
        for part in ref[2:].split("/"):
            part = part.replace("~1", "/").replace("~0", "~")
            if isinstance(node, dict) and part in node:
                node = node[part]
            elif isinstance(node, list) and part.isdigit() and int(part) < len(node):
                node = node[int(part)]
            else:
                return None
        return node

    def deref(self, obj, where):
        """Follow $refs of non-schema objects. Returns (object, unresolved_ref)."""
        seen = []
        while isinstance(obj, dict) and "$ref" in obj:
            ref = obj["$ref"]
            target = self.lookup(ref)
            if ref in seen or not isinstance(target, dict):
                self.warn(ref, where)
                return None, ref
            seen.append(ref)
            obj = {**target, **{k: v for k, v in obj.items() if k != "$ref"}}
        return obj, None

    def resolve(self, schema, stack, where):
        if not isinstance(schema, dict):
            schema = {}  # 3.1 boolean schemas
        name, refs, siblings = None, [], {}
        while "$ref" in schema:
            ref = schema["$ref"]
            if ref in stack or ref in refs:
                return Resolved({}, name or ref_name(ref), recursive=True)
            target = self.lookup(ref)
            if not isinstance(target, dict):
                self.warn(ref, where)
                return Resolved({}, name or ref_name(ref), unresolved=ref)
            name = name or ref_name(ref)
            refs.append(ref)
            siblings = {**{k: v for k, v in schema.items() if k != "$ref"}, **siblings}
            schema = target
        res = Resolved({**schema, **siblings}, name, tuple(refs), nullable=schema.get("nullable") is True)
        inner_stack = list(stack) + refs

        if "allOf" in res.schema:
            parts = res.schema["allOf"]
            res.schema, res.all_of = self.merge_all_of(res.schema, inner_stack, where)
            # `allOf: [$ref]` is a common way to attach a description/default to a $ref.
            if len(parts) == 1 and isinstance(parts[0], dict) and "$ref" in parts[0]:
                single = self.resolve(parts[0], inner_stack, where)
                if not (single.unresolved or single.recursive):
                    res.name = res.name or single.name
                    res.refs = res.refs + single.refs
                    res.all_of = None

        # `oneOf: [X, {type: null}]` is how 3.1 spells "nullable X".
        for key in ("oneOf", "anyOf"):
            variants = res.schema.get(key)
            if isinstance(variants, list) and len(variants) == 2:
                non_null = [v for v in variants if not is_null_schema(v)]
                if len(non_null) == 1:
                    inner = self.resolve(non_null[0], inner_stack, where)
                    rest = {k: v for k, v in res.schema.items() if k != key}
                    inner.schema = {**inner.schema, **rest}
                    inner.name = res.name or inner.name
                    inner.refs = res.refs + inner.refs
                    inner.nullable = True
                    return inner
        return res

    def merge_all_of(self, schema, stack, where):
        merged = {k: v for k, v in schema.items() if k != "allOf"}
        props = dict(merged.pop("properties", {}))
        required = list(merged.pop("required", []))
        labels, unresolved = [], []
        for part in schema["allOf"]:
            res = self.resolve(part, stack, where)
            if res.unresolved or res.recursive:
                labels.append(self.type_label(res, stack, where))
                if res.unresolved:
                    unresolved.append(res.unresolved)
                continue
            labels.append(f"`{res.name}`" if res.name else "inline")
            sub = res.schema
            props.update(sub.get("properties", {}))
            required += [r for r in sub.get("required", []) if r not in required]
            for k, v in sub.items():
                if k not in ("properties", "required") and k not in merged:
                    merged[k] = v
        if props:
            merged["properties"] = props
            merged.setdefault("type", "object")
        if required:
            merged["required"] = required
        if unresolved:
            merged["x-unresolved-parts"] = unresolved
        return merged, labels

    # -- schema labels ------------------------------------------------------

    def is_object(self, s):
        types, _ = schema_types(s)
        return "object" in types or "properties" in s or (not types and "additionalProperties" in s)

    def is_structured(self, res):
        """True when the schema has fields to list (rows below its own row)."""
        if res.unresolved or res.recursive:
            return False
        s = res.schema
        types, _ = schema_types(s)
        if "oneOf" in s or "anyOf" in s or s.get("properties") or isinstance(s.get("additionalProperties"), dict):
            return True
        if s.get("additionalProperties") is True:
            return True
        return "array" in types

    def type_label(self, res, stack, where, in_array=False):
        if res.unresolved:
            return f"`{res.name}` (unresolved $ref)"
        if res.recursive:
            return f"`{res.name}` (recursive, see above)"
        s = res.schema
        types, has_null = schema_types(s)
        base = self.base_label(res, types, stack, where, in_array)
        return base + (" | null" if res.nullable or has_null else "")

    def base_label(self, res, types, stack, where, in_array):
        s = res.schema
        for key in ("oneOf", "anyOf"):
            if isinstance(s.get(key), list):
                return f"{key} (see below)"
        if len(types) > 1:
            return " | ".join(types)
        t = types[0] if types else None
        if t is None and "items" in s:
            t = "array"
        if t is None and self.is_object(s):
            t = "object"
        stack = list(stack) + list(res.refs)
        if t == "array":
            items = self.resolve(s.get("items", {}), stack, where)
            return "array of " + self.type_label(items, stack, where, in_array=True)
        if t == "object":
            ap = s.get("additionalProperties")
            if (ap is True or isinstance(ap, dict)) and not s.get("properties"):
                value = "any" if ap is True else self.type_label(self.resolve(ap, stack, where), stack, where)
                return "map of string → " + value
            if res.name:
                return f"`{res.name}`" if in_array else f"object (`{res.name}`)"
            return "object"
        details = [d for d in (s.get("format"), f"`{res.name}`" if res.name else None) if d]
        label = t or "any"
        return f"{label} ({', '.join(details)})" if details else label

    def variant_label(self, res, stack, where):
        if res.name and not (res.unresolved or res.recursive):
            return f"`{res.name}`"
        return self.type_label(res, stack, where)

    def enum_values(self, res, stack, where):
        if res.unresolved or res.recursive:
            return None
        s = res.schema
        if "enum" in s:
            return s["enum"]
        if "const" in s:
            return [s["const"]]
        types, _ = schema_types(s)
        if "array" in types or (not types and "items" in s):
            items = self.resolve(s.get("items", {}), list(stack) + list(res.refs), where)
            if not self.is_structured(items):
                return self.enum_values(items, stack, where)
        return None

    def constraints(self, res, stack, where):
        if res.unresolved or res.recursive:
            return ""
        s = res.schema
        out = []
        lo, hi = s.get("minimum"), s.get("maximum")
        emin, emax = s.get("exclusiveMinimum"), s.get("exclusiveMaximum")
        if lo is not None:
            out.append(f"min: {'>' if emin is True else ''}{fmt_number(lo)}")
        if emin is not None and not isinstance(emin, bool):
            out.append(f"min: >{fmt_number(emin)}")
        if hi is not None:
            out.append(f"max: {'<' if emax is True else ''}{fmt_number(hi)}")
        if emax is not None and not isinstance(emax, bool):
            out.append(f"max: <{fmt_number(emax)}")
        if "multipleOf" in s:
            out.append(f"multiple of: {fmt_number(s['multipleOf'])}")
        length = range_text(s.get("minLength"), s.get("maxLength"))
        if length:
            out.append(f"length: {length}")
        if "pattern" in s:
            out.append(f"pattern: `{s['pattern']}`")
        items = range_text(s.get("minItems"), s.get("maxItems"))
        if items:
            out.append(f"items: {items}")
        if s.get("uniqueItems"):
            out.append("unique items")
        props = range_text(s.get("minProperties"), s.get("maxProperties"))
        if props:
            out.append(f"properties: {props}")
        if s.get("additionalProperties") is False:
            out.append("no additional properties")
        types, _ = schema_types(s)
        if "array" in types or (not types and "items" in s):
            item_res = self.resolve(s.get("items", {}), list(stack) + list(res.refs), where)
            if not self.is_structured(item_res):
                item_constraints = self.constraints(item_res, stack, where)
                if item_constraints:
                    out += [f"each {c}" for c in item_constraints.split(", ")]
        return ", ".join(out)

    def describe(self, res, extra_before=(), has_enum=False, all_of=True):
        s = res.schema
        parts = list(extra_before)
        if not (res.unresolved or res.recursive):
            parts.append(s.get("description", ""))
            if s.get("deprecated"):
                parts.append("deprecated")
            if s.get("readOnly"):
                parts.append("read-only")
            if s.get("writeOnly"):
                parts.append("write-only")
            if "default" in s:
                parts.append(f"default: `{fmt_value(s['default'])}`")
            if all_of and res.all_of:
                parts.append("allOf: " + " + ".join(res.all_of))
            disc = s.get("discriminator")
            if isinstance(disc, dict) and "propertyName" in disc:
                parts.append(f"discriminator: `{disc['propertyName']}`")
            elif isinstance(disc, str):
                parts.append(f"discriminator: `{disc}`")
        if has_enum:
            parts.append("See below.")
        return join_sentences(parts) + ("." if has_enum else "")

    # -- schema flattening --------------------------------------------------

    def flatten_root(self, res, where):
        block = Block()
        s = res.schema
        if (
            not (res.unresolved or res.recursive)
            and (s.get("properties") or "oneOf" in s or "anyOf" in s or "x-unresolved-parts" in s)
        ):
            self.children(res, "", "", [], where, block)
        else:
            self.field(res, BODY, "", "no", [], where, block, root=True)
        return block

    def field(self, res, display, prefix, optional, stack, where, block, root=False):
        enum = self.enum_values(res, stack, where)
        label = self.type_label(res, stack, where)
        block.rows.append([
            "*(body)*" if display == BODY else f"`{display}`",
            label,
            optional,
            self.constraints(res, stack, where),
            self.describe(res, has_enum=bool(enum), all_of=not root),
        ])
        if enum:
            block.enums.append((display, enum))
        self.children(res, display, prefix, stack, where, block)

    def children(self, res, display, prefix, stack, where, block):
        if res.unresolved or res.recursive:
            return
        s = res.schema
        stack = list(stack) + list(res.refs)
        join = lambda name: f"{prefix}.{name}" if prefix else name  # noqa: E731

        for ref in s.get("x-unresolved-parts", []):
            block.rows.append([
                "*(body)*" if display in ("", BODY) else f"`{display}`",
                f"`{ref_name(ref)}` (unresolved $ref)", "", "", "allOf part",
            ])

        required = s.get("required", [])
        for name, prop in (s.get("properties") or {}).items():
            path = join(name)
            prop_res = self.resolve(prop, stack, where)
            self.field(prop_res, path, path, "no" if name in required else "yes", stack, where, block)

        ap = s.get("additionalProperties")
        if ap is True or isinstance(ap, dict):
            path = join("<key>")
            self.field(self.resolve(ap if isinstance(ap, dict) else {}, stack, where), path, path, "–", stack, where, block)

        types, _ = schema_types(s)
        if "array" in types or (not types and "items" in s):
            items = self.resolve(s.get("items", {}), stack, where)
            if self.is_structured(items):
                path = prefix + "[]"
                self.children(items, path, path, stack, where, block)

        for key in ("oneOf", "anyOf"):
            variants = s.get(key)
            if not isinstance(variants, list):
                continue
            for i, variant in enumerate(variants, 1):
                vres = self.resolve(variant, stack, where)
                sub = Block()
                if display in ("", BODY):
                    title = f"*Variant {i}: {self.variant_label(vres, stack, where)}*"
                    structured = vres.schema.get("properties") or "oneOf" in vres.schema or "anyOf" in vres.schema
                    if structured and not (vres.unresolved or vres.recursive):
                        self.children(vres, "", prefix, stack, where, sub)
                    else:
                        self.field(vres, BODY, prefix, "no", stack, where, sub)
                else:
                    title = f"*`{display}` – Variant {i}: {self.variant_label(vres, stack, where)}*"
                    self.field(vres, display, prefix, "no", stack, where, sub)
                block.variants.append((title, sub))

    def render_block(self, block):
        lines = []
        if block.rows:
            lines += table(["Field", "Type", "Optional", "Constraints", "Description"], block.rows)
        for display, values in block.enums:
            title = "**Body allowed values:**" if display == BODY else f"**`{display}` allowed values:**"
            lines += [title] + [f"- `{fmt_value(v)}`" for v in values] + [""]
        for title, sub in block.variants:
            lines += [title, ""] + self.render_block(sub)
        return lines

    def root_heading_label(self, res, stack, where):
        if res.unresolved or res.recursive:
            return self.type_label(res, stack, where)
        s = res.schema
        for key in ("oneOf", "anyOf"):
            if isinstance(s.get(key), list):
                disc = s.get("discriminator")
                if isinstance(disc, dict) and "propertyName" in disc:
                    return f"{key} (discriminator: `{disc['propertyName']}`)"
                return key
        if res.name:
            return f"`{res.name}`"
        label = self.type_label(res, stack, where)
        return "inline schema" if label == "object" else label

    def root_summary_label(self, res, stack, where):
        s = res.schema
        if not (res.unresolved or res.recursive):
            for key in ("oneOf", "anyOf"):
                if isinstance(s.get(key), list):
                    names = [self.variant_label(self.resolve(v, stack, where), stack, where) for v in s[key]]
                    return f"{key}: " + ", ".join(names)
        return self.root_heading_label(res, stack, where)

    def schema_section(self, heading, schema, where):
        """Heading, notes, field table, enum lists and variants for one body schema."""
        res = self.resolve(schema, [], where)
        lines = [f"##### {heading} – {self.root_heading_label(res, [], where)}", ""]
        if not (res.unresolved or res.recursive):
            if res.all_of:
                lines += [f"*allOf: {' + '.join(res.all_of)}, merged*", ""]
            if res.schema.get("description") and (res.schema.get("properties") or "oneOf" in res.schema or "anyOf" in res.schema):
                lines += [res.schema["description"], ""]
            if res.schema.get("additionalProperties") is False and res.schema.get("properties"):
                lines += ["*No additional properties allowed.*", ""]
        return lines + self.render_block(self.flatten_root(res, where))

    # -- document parts -----------------------------------------------------

    def heading(self, level, text):
        anchor = self.slugger.slug(text)
        self.lines += ["#" * level + " " + text, ""]
        return anchor

    def auth_line(self, op):
        security = op["security"] if "security" in op else self.spec.get("security")
        if security is None:
            return None
        if not security:
            return "**Auth:** none"
        schemes = self.spec.get("components", {}).get("securitySchemes", {})
        alternatives = []
        for requirement in security:
            if not requirement:
                alternatives.append("anonymous")
                continue
            parts = []
            for name, scopes in requirement.items():
                scheme, _ = self.deref(schemes.get(name, {}), f"security scheme `{name}`")
                text = f"`{name}`"
                kind = self.scheme_kind(scheme or {})
                if kind:
                    text += f" ({kind})"
                if scopes:
                    text += " scopes: " + ", ".join(f"`{s}`" for s in scopes)
                parts.append(text)
            alternatives.append(" + ".join(parts))
        return "**Auth:** " + " or ".join(alternatives)

    @staticmethod
    def scheme_kind(scheme):
        t = scheme.get("type")
        if t == "http":
            kind = f"HTTP {scheme.get('scheme', '')}".strip()
            if scheme.get("bearerFormat"):
                kind += f", {scheme['bearerFormat']}"
            return kind
        if t == "apiKey":
            return f"API key in {scheme.get('in', '?')} `{scheme.get('name', '?')}`"
        if t == "oauth2":
            return "OAuth2"
        if t == "openIdConnect":
            return "OpenID Connect"
        if t == "mutualTLS":
            return "mutual TLS"
        return t

    def merged_parameters(self, path_item, op, ctx):
        merged = {}
        for raw in list(path_item.get("parameters", [])) + list(op.get("parameters", [])):
            param, unresolved = self.deref(raw, ctx)
            if unresolved:
                merged[("$ref", unresolved)] = (None, unresolved)
            else:
                merged[(param.get("name"), param.get("in"))] = (param, None)
        return list(merged.values())

    def render_parameters(self, params, ctx):
        self.lines += ["#### Parameters", ""]
        if not params:
            self.lines += ["None.", ""]
            return
        rows, enums = [], []
        for param, unresolved in params:
            if unresolved:
                rows.append([f"`{ref_name(unresolved)}`", "?", f"`{ref_name(unresolved)}` (unresolved $ref)", "?", "", ""])
                continue
            name = param.get("name", "")
            where = f"{ctx} › `{name}`"
            schema = param.get("schema")
            if schema is None:
                content = param.get("content") or {}
                schema = next(iter(content.values()), {}).get("schema", {}) if content else {}
            res = self.resolve(schema, [], where)
            enum = self.enum_values(res, [], where)
            extra = [param.get("description", ""), "deprecated" if param.get("deprecated") else ""]
            required = param.get("required") or param.get("in") == "path"
            rows.append([
                f"`{name}`",
                param.get("in", ""),
                self.type_label(res, [], where),
                "yes" if required else "no",
                self.constraints(res, [], where),
                self.describe(res, extra_before=extra, has_enum=bool(enum)),
            ])
            if enum:
                enums.append((name, enum))
        self.lines += table(["Name", "In", "Type", "Required", "Constraints", "Description"], rows)
        for name, values in enums:
            self.lines += [f"**`{name}` allowed values:**"] + [f"- `{fmt_value(v)}`" for v in values] + [""]

    def render_request_body(self, op, ctx):
        self.lines += ["#### Request body", ""]
        if "requestBody" not in op:
            self.lines += ["None.", ""]
            return
        body, unresolved = self.deref(op["requestBody"], f"{ctx} › request body")
        if unresolved:
            self.lines += [f"`{ref_name(unresolved)}` (unresolved $ref)", ""]
            return
        self.lines += [f"Required: {'yes' if body.get('required') else 'no'}", ""]
        if body.get("description"):
            self.lines += [body["description"], ""]
        content = body.get("content") or {}
        if not content:
            self.lines += ["No content types declared.", ""]
            return
        rows = []
        for ct, media in content.items():
            where = f"{ctx} › request body (`{ct}`)"
            if media and "schema" in media:
                rows.append([f"`{ct}`", self.root_summary_label(self.resolve(media["schema"], [], where), [], where)])
            else:
                rows.append([f"`{ct}`", "–"])
        self.lines += table(["Content-Type", "Schema"], rows)
        for ct, media in content.items():
            where = f"{ctx} › request body (`{ct}`)"
            if media and "schema" in media:
                self.lines += self.schema_section(f"`{ct}`", media["schema"], where)
            else:
                self.lines += [f"##### `{ct}`", "", "No schema.", ""]

    def render_responses(self, op, ctx):
        self.lines += ["#### Responses", ""]
        responses = op.get("responses") or {}
        if not responses:
            self.lines += ["None declared.", ""]
            return
        resolved = []
        for code, raw in responses.items():
            code = str(code)
            resp, unresolved = self.deref(raw, f"{ctx} › {code}")
            resolved.append((code, resp, unresolved))

        rows = []
        for code, resp, unresolved in resolved:
            if unresolved:
                rows.append([code, f"`{ref_name(unresolved)}` (unresolved $ref)", "–", "–"])
                continue
            content = resp.get("content") or {}
            cts, schemas = [], []
            for ct, media in content.items():
                where = f"{ctx} › {code} (`{ct}`)"
                cts.append(f"`{ct}`")
                if media and "schema" in media:
                    schemas.append(self.root_summary_label(self.resolve(media["schema"], [], where), [], where))
                else:
                    schemas.append("–")
            rows.append([code, resp.get("description", ""), "<br>".join(cts) or "–", "<br>".join(schemas) or "–"])
        self.lines += table(["Status", "Description", "Content-Type", "Schema"], rows)

        for code, resp, unresolved in resolved:
            title = status_title(code)
            if unresolved:
                self.lines += [f"##### {title}", "", f"`{ref_name(unresolved)}` (unresolved $ref)", ""]
                continue
            content = resp.get("content") or {}
            if not content:
                self.lines += [f"##### {title}", "", "No body.", ""]
            for ct, media in content.items():
                where = f"{ctx} › {code} (`{ct}`)"
                heading = title if len(content) == 1 else f"{title} – `{ct}`"
                if media and "schema" in media:
                    self.lines += self.schema_section(heading, media["schema"], where)
                else:
                    self.lines += [f"##### {heading}", "", f"Content-Type `{ct}`, no schema.", ""]
            self.render_response_headers(resp, f"{ctx} › {code}")

    def render_response_headers(self, resp, ctx):
        headers = {k: v for k, v in (resp.get("headers") or {}).items() if k.lower() != "content-type"}
        if not headers:
            return
        rows, enums = [], []
        for name, raw in headers.items():
            where = f"{ctx} › header `{name}`"
            header, unresolved = self.deref(raw, where)
            if unresolved:
                rows.append([f"`{name}`", f"`{ref_name(unresolved)}` (unresolved $ref)", "", ""])
                continue
            schema = header.get("schema")
            if schema is None:
                content = header.get("content") or {}
                schema = next(iter(content.values()), {}).get("schema", {}) if content else {}
            res = self.resolve(schema, [], where)
            enum = self.enum_values(res, [], where)
            extra = [header.get("description", ""), "deprecated" if header.get("deprecated") else ""]
            rows.append([
                f"`{name}`",
                self.type_label(res, [], where),
                self.constraints(res, [], where),
                self.describe(res, extra_before=extra, has_enum=bool(enum)),
            ])
            if enum:
                enums.append((name, enum))
        self.lines += ["**Response headers:**", ""]
        self.lines += table(["Header", "Type", "Constraints", "Description"], rows)
        for name, values in enums:
            self.lines += [f"**`{name}` allowed values:**"] + [f"- `{fmt_value(v)}`" for v in values] + [""]

    def render_operation(self, path, method, op, path_item):
        ctx = f"{method.upper()} {path}"
        anchor = self.heading(3, ctx)
        meta = []
        if op.get("operationId"):
            meta.append(f"`{op['operationId']}`")
        tags = list(dict.fromkeys(op.get("tags") or []))
        if len(tags) > 1:
            meta.append("Tags: " + ", ".join(tags))
        if meta:
            self.lines += [" · ".join(meta), ""]
        if op.get("summary"):
            self.lines += [f"**{op['summary']}**", ""]
        if op.get("description"):
            self.lines += [op["description"], ""]
        if op.get("deprecated"):
            self.lines += ["> ⚠️ **Deprecated.**", ""]
        auth = self.auth_line(op)
        if auth:
            self.lines += [auth, ""]
        self.render_parameters(self.merged_parameters(path_item, op, ctx), ctx)
        self.render_request_body(op, ctx)
        self.render_responses(op, ctx)
        return anchor

    def render(self):
        info = self.spec.get("info") or {}
        title = f"{info.get('title') or 'API'}" + (f" ({info['version']})" if info.get("version") else "")
        self.heading(1, title)
        if info.get("description"):
            self.lines += [str(info["description"]), ""]
        self.lines += [f"**Spec:** {self.version_label}", ""]
        servers = self.spec.get("servers") or []
        if servers:
            self.lines += ["**Servers:**"]
            for server in servers:
                desc = f" – {server['description']}" if server.get("description") else ""
                self.lines.append(f"- `{server.get('url', '')}`{desc}")
            self.lines.append("")
        header = self.lines
        self.lines = []
        self.slugger.slug("Table of contents")

        # Collect operations in spec order.
        operations = []
        for path, raw_item in (self.spec.get("paths") or {}).items():
            item, unresolved = self.deref(raw_item, f"path {path}")
            if unresolved:
                continue
            for method, op in item.items():
                if method.lower() in HTTP_METHODS and isinstance(op, dict):
                    operations.append((path, method.lower(), op, item))

        declared = [t["name"] for t in self.spec.get("tags") or [] if isinstance(t, dict) and "name" in t]
        tag_desc = {t["name"]: t.get("description", "") for t in self.spec.get("tags") or [] if isinstance(t, dict) and "name" in t}
        used = []
        for _, _, op, _ in operations:
            used += [t for t in op.get("tags") or [] if t not in used]
        tag_order = list(dict.fromkeys(declared)) + sorted(t for t in used if t not in declared)
        primary = {t: [] for t in tag_order}
        secondary = {t: [] for t in tag_order}
        untagged = []
        for idx, (_, _, op, _) in enumerate(operations):
            tags = list(dict.fromkeys(op.get("tags") or []))
            if not tags:
                untagged.append(idx)
                continue
            primary[tags[0]].append(idx)
            for t in tags[1:]:
                secondary[t].append(idx)

        def op_title(idx):
            path, method, _, _ = operations[idx]
            return f"{method.upper()} {path}"

        anchors, sections, toc = {}, [], []
        groups = [(t, primary[t], secondary[t], tag_desc.get(t, "")) for t in tag_order]
        if untagged:
            groups.append(("Untagged", untagged, [], ""))
        for tag, prim, sec, desc in groups:
            tag_anchor = self.heading(2, tag)
            toc.append(f"- [{tag}](#{tag_anchor})")
            if desc:
                self.lines += [desc, ""]
            if not prim and not sec:
                self.lines += ["No endpoints.", ""]
            first_tag = lambda i: (operations[i][2].get("tags") or ["?"])[0]  # noqa: E731
            if sec:
                for idx in sec:
                    self.lines.append(
                        f"- [{op_title(idx)}](#{LINK_PLACEHOLDER.format(idx)}) ↗ *listed under {first_tag(idx)}*"
                    )
                self.lines.append("")
            for idx in prim:
                path, method, op, item = operations[idx]
                anchors[idx] = self.render_operation(path, method, op, item)
                dep = " *(deprecated)*" if op.get("deprecated") else ""
                toc.append(f"  - [{op_title(idx)}](#{anchors[idx]}){dep}")
            for idx in sec:
                toc.append(f"  - [{op_title(idx)}](#{LINK_PLACEHOLDER.format(idx)}) ↗ *listed under {first_tag(idx)}*")

        if self.warnings:
            self.lines += ["---", ""]
            self.heading(2, "Warnings")
            for ref, where in self.warnings:
                self.lines.append(f"- Unresolved `$ref`: `{ref}` (used in {where})")
            self.lines.append("")

        text = "\n".join(header + ["## Table of contents", ""] + toc + [""] + self.lines)
        for idx, anchor in anchors.items():
            text = text.replace(LINK_PLACEHOLDER.format(idx), anchor)
        text = re.sub(r"\n{3,}", "\n\n", text)
        return text.rstrip("\n") + "\n"


def main(argv=None):
    parser = argparse.ArgumentParser(description="Render an OpenAPI 3.x / Swagger 2.0 spec as Markdown.")
    parser.add_argument("spec", type=Path, help="path to the spec (.json, .yaml or .yml)")
    parser.add_argument("-o", "--output", type=Path, help="write Markdown here instead of stdout")
    args = parser.parse_args(argv)

    raw = load_spec(args.spec)
    if not isinstance(raw, dict):
        parser.error(f"{args.spec} is not an OpenAPI document")
    if str(raw.get("swagger", "")).startswith("2"):
        label, spec = f"Swagger {raw['swagger']}", swagger2_to_oas3(raw)
    elif "openapi" in raw:
        label, spec = f"OpenAPI {raw['openapi']}", raw
    else:
        parser.error(f"{args.spec} has neither an `openapi` nor a `swagger` field")

    renderer = Renderer(spec, label)
    markdown = renderer.render()
    if args.output:
        with open(args.output, "w", encoding="utf-8", newline="\n") as f:
            f.write(markdown)
    else:
        sys.stdout.write(markdown)

    for ref, where in renderer.warnings:
        print(f"warning: unresolved $ref {ref} (used in {where})", file=sys.stderr)
    return 1 if renderer.warnings else 0


if __name__ == "__main__":
    sys.exit(main())
