/* DESIGN OR DEATH — content pools.
   Loaded as a plain script (not fetched JSON) so index.html works from
   file:// with no server — same convention as rapscore/citydrawer. */
const DOD_CONTENT = {
  // KERN! — short, legible words with interior letters worth spacing.
  kern: {
    words: [
      "TYPE", "DESIGN", "KERNING", "LAYOUT", "SPACING", "GRID", "SERIF",
      "PIXEL", "MARGIN", "BASELINE", "WEIGHT", "LEADING", "VECTOR",
      "CANVAS", "FORMAT", "RHYTHM", "STROKE", "GLYPH", "MOTION", "CONTRAST"
    ],
    // Phrases that say what to do. Mark exactly TWO loose letters with [X]
    // (one per thumbstick); "/" starts a new line. Keep lines to ~9 characters.
    // Loose letters read best in the middle of a word, not at its edge.
    phrases: [
      "T[O]O/CL[O]SE",
      "MIND/T[H]E G[A]P",
      "SP[A]CE/M[E] OUT",
      "L[O]OK/CL[O]SER",
      "N[O]T/QU[I]TE",
      "KE[R]N/BO[T]H",
      "TW[O]/TH[U]MBS",
      "A LI[T]TLE/L[E]FT",
      "H[E]LVET[I]CA",
      "TI[G]HT[E]N",
      "EV[E]N IT/O[U]T",
      "ALM[O]ST/TH[E]RE",
      "D[E]SIGN/OR D[E]ATH",
      "CL[O]SE/EN[O]UGH",
      "PUT IT/B[A]C[K]"
    ]
  },
  // LEAD! — five short lines each. Lines 2 and 4 are the loose ones.
  lead: {
    texts: [
      ["White space", "is not empty.", "It is the pause", "that lets the", "words breathe."],
      ["Good type", "goes unnoticed.", "Bad type", "is everywhere", "you look."],
      ["Set it once.", "Read it twice.", "Then move it", "one more pixel", "to the left."],
      ["Leading is", "the air", "between lines.", "Too little", "and they choke."],
      ["Every line", "wants the same", "room to stand.", "Give it that", "and step away."],
      ["Measure twice.", "Nudge once.", "Squint at it.", "Nudge again.", "Ship it."]
    ]
  }
};
