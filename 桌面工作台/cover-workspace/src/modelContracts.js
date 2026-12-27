const STRING_ARRAY = {
  type: "array",
  items: { type: "string" }
};

export const SCRIPT_DECONSTRUCTION_RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "scriptUnderstanding",
    "readingAnnotations",
    "coreExtraction",
    "compressionLadder",
    "titleSystem",
    "titleQualityCheck",
    "visualDeconstruction",
    "visualTranslation",
    "pathExpressionTrials",
    "rejectedPathExpressions",
    "trialComparisonForRound2",
    "reasoningSummary",
    "warnings"
  ],
  properties: {
    scriptUnderstanding: {
      type: "object",
      additionalProperties: false,
      required: [
        "surfaceTopic",
        "coreStatement",
        "coreConflict",
        "keyConclusion",
        "targetAudience",
        "audiencePain",
        "audienceBenefit",
        "primaryEmotion",
        "secondaryEmotion"
      ],
      properties: {
        surfaceTopic: { type: "string" },
        coreStatement: { type: "string" },
        coreConflict: { type: "string" },
        keyConclusion: { type: "string" },
        targetAudience: { type: "string" },
        audiencePain: { type: "string" },
        audienceBenefit: { type: "string" },
        primaryEmotion: { type: "string" },
        secondaryEmotion: { type: "string" }
      }
    },
    readingAnnotations: {
      type: "object",
      additionalProperties: false,
      required: ["themeSentences", "arguments", "evidence", "dataPoints", "turningPoints", "conclusions"],
      properties: {
        themeSentences: STRING_ARRAY,
        arguments: STRING_ARRAY,
        evidence: STRING_ARRAY,
        dataPoints: STRING_ARRAY,
        turningPoints: STRING_ARRAY,
        conclusions: STRING_ARRAY
      }
    },
    coreExtraction: {
      type: "object",
      additionalProperties: false,
      required: ["repeatedSubject", "keyVerbs", "authorAttitude", "supportChain", "testableCoreStatement"],
      properties: {
        repeatedSubject: { type: "string" },
        keyVerbs: STRING_ARRAY,
        authorAttitude: { type: "string" },
        supportChain: STRING_ARRAY,
        testableCoreStatement: { type: "string" }
      }
    },
    compressionLadder: {
      type: "object",
      additionalProperties: false,
      required: ["summary30", "motherSentence15", "coverPress8"],
      properties: {
        summary30: { type: "string" },
        motherSentence15: { type: "string" },
        coverPress8: { type: "string" }
      }
    },
    titleSystem: {
      type: "object",
      additionalProperties: false,
      required: ["coverTitleCandidates", "coverSubtitleCandidates", "platformTitleCandidates", "fiveTitleVariants"],
      properties: {
        coverTitleCandidates: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["text", "type", "fitReason"],
            properties: {
              text: { type: "string" },
              type: { type: "string" },
              fitReason: { type: "string" }
            }
          }
        },
        coverSubtitleCandidates: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["text", "fitReason"],
            properties: {
              text: { type: "string" },
              fitReason: { type: "string" }
            }
          }
        },
        platformTitleCandidates: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["version", "text", "fitReason"],
            properties: {
              version: { type: "string" },
              text: { type: "string" },
              fitReason: { type: "string" }
            }
          }
        },
        fiveTitleVariants: {
          type: "object",
          additionalProperties: false,
          required: ["question", "contrast", "method", "list", "opinion"],
          properties: {
            question: { type: "string" },
            contrast: { type: "string" },
            method: { type: "string" },
            list: { type: "string" },
            opinion: { type: "string" }
          }
        }
      }
    },
    titleQualityCheck: {
      type: "object",
      additionalProperties: false,
      required: ["relationship", "benefit", "depth", "emotionOrHumor", "truthfulnessRisk"],
      properties: {
        relationship: { type: "string" },
        benefit: { type: "string" },
        depth: { type: "string" },
        emotionOrHumor: { type: "string" },
        truthfulnessRisk: { type: "string" }
      }
    },
    visualDeconstruction: {
      type: "object",
      additionalProperties: false,
      required: [
        "concretePeople",
        "concreteObjects",
        "concreteScenes",
        "concreteEvents",
        "organizationsProductsPlatforms",
        "abstractConceptTranslations",
        "candidateSubjects",
        "candidateBackgrounds",
        "candidateAuxiliaryElements",
        "discardedElements"
      ],
      properties: {
        concretePeople: STRING_ARRAY,
        concreteObjects: STRING_ARRAY,
        concreteScenes: STRING_ARRAY,
        concreteEvents: STRING_ARRAY,
        organizationsProductsPlatforms: STRING_ARRAY,
        abstractConceptTranslations: STRING_ARRAY,
        candidateSubjects: STRING_ARRAY,
        candidateBackgrounds: STRING_ARRAY,
        candidateAuxiliaryElements: STRING_ARRAY,
        discardedElements: STRING_ARRAY
      }
    },
    visualTranslation: {
      type: "object",
      additionalProperties: false,
      required: ["subject", "scene", "action", "style", "composition", "color", "textLayout", "bannedElements"],
      properties: {
        subject: { type: "string" },
        scene: { type: "string" },
        action: { type: "string" },
        style: { type: "string" },
        composition: { type: "string" },
        color: { type: "string" },
        textLayout: { type: "string" },
        bannedElements: STRING_ARRAY
      }
    },
    pathExpressionTrials: {
      type: "array",
      maxItems: 4,
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "skillName",
          "folderPath",
          "pathSemanticReading",
          "applicability",
          "expressionConcept",
          "coverTitle",
          "coverSubtitle",
          "platformTitle",
          "mainImage",
          "background",
          "layerStructure",
          "concreteNounsUsed",
          "whyThisExpressionWorks",
          "weaknessOrRisk"
        ],
        properties: {
          skillName: { type: "string" },
          folderPath: { type: "string" },
          pathSemanticReading: { type: "string" },
          applicability: { type: "string" },
          expressionConcept: { type: "string" },
          coverTitle: { type: "string" },
          coverSubtitle: { type: "string" },
          platformTitle: { type: "string" },
          mainImage: { type: "string" },
          background: { type: "string" },
          layerStructure: { type: "string" },
          concreteNounsUsed: STRING_ARRAY,
          whyThisExpressionWorks: { type: "string" },
          weaknessOrRisk: { type: "string" }
        }
      }
    },
    rejectedPathExpressions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["skillName", "folderPath", "rejectReason"],
        properties: {
          skillName: { type: "string" },
          folderPath: { type: "string" },
          rejectReason: { type: "string" }
        }
      }
    },
    trialComparisonForRound2: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["skillName", "folderPath", "trialEffect", "matchQuestionForRound2"],
        properties: {
          skillName: { type: "string" },
          folderPath: { type: "string" },
          trialEffect: { type: "string" },
          matchQuestionForRound2: { type: "string" }
        }
      }
    },
    reasoningSummary: { type: "string" },
    warnings: STRING_ARRAY
  }
};

export const SKILL_SELECTION_RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["selectedAtomicSkill", "reasoningSummary", "warnings"],
  properties: {
    selectedAtomicSkill: {
      type: "object",
      additionalProperties: false,
      required: ["id", "name", "folderPath", "selectionReason"],
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        folderPath: { type: "string" },
        selectionReason: { type: "string" }
      }
    },
    reasoningSummary: { type: "string" },
    warnings: {
      type: "array",
      items: { type: "string" }
    }
  }
};

export const STYLE_SELECTION_RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["selectedStyle", "reasoningSummary", "warnings"],
  properties: {
    selectedStyle: {
      type: "object",
      additionalProperties: false,
      required: ["name", "fitReason", "notFitBoundaries"],
      properties: {
        name: { type: "string" },
        fitReason: { type: "string" },
        notFitBoundaries: {
          type: "array",
          items: { type: "string" }
        }
      }
    },
    reasoningSummary: { type: "string" },
    warnings: {
      type: "array",
      items: { type: "string" }
    }
  }
};

export const FINAL_PROMPT_RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "selectedStyle",
    "selectedReferenceImage",
    "matchedExperimentExamples",
    "promptSources",
    "generatedImagePrompt",
    "secondPassPackage",
    "reasoningSummary",
    "warnings"
  ],
  properties: {
    selectedStyle: {
      type: "object",
      additionalProperties: false,
      required: ["name", "folderPath", "fitReason", "notFitBoundaries"],
      properties: {
        name: { type: "string" },
        folderPath: { type: "string" },
        fitReason: { type: "string" },
        notFitBoundaries: {
          type: "array",
          items: { type: "string" }
        }
      }
    },
    selectedReferenceImage: {
      type: "object",
      additionalProperties: false,
      required: ["name", "imagePath", "folderPath"],
      properties: {
        name: { type: "string" },
        imagePath: { type: "string" },
        folderPath: { type: "string" }
      }
    },
    matchedExperimentExamples: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["experimentName", "experimentFolderPath", "imagePaths", "evidence"],
        properties: {
          experimentName: { type: "string" },
          experimentFolderPath: { type: "string" },
          imagePaths: {
            type: "array",
            items: { type: "string" }
          },
          evidence: { type: "string" }
        }
      }
    },
    promptSources: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "path", "role"],
        properties: {
          name: { type: "string" },
          path: { type: "string" },
          role: { type: "string" }
        }
      }
    },
    generatedImagePrompt: {
      type: "object",
      additionalProperties: false,
      required: ["positivePrompt", "negativePrompt", "titleText", "layoutInstructions", "materialUsage"],
      properties: {
        positivePrompt: { type: "string" },
        negativePrompt: { type: "string" },
        titleText: { type: "string" },
        layoutInstructions: { type: "string" },
        materialUsage: { type: "string" }
      }
    },
    secondPassPackage: {
      type: "object",
      additionalProperties: false,
      required: [
        "systemPromptDocumentPaths",
        "atomicSkillRootDocumentPaths",
        "referenceImagePaths",
        "experimentImagePaths",
        "userMaterialPaths",
        "finalPrompt"
      ],
      properties: {
        systemPromptDocumentPaths: {
          type: "array",
          items: { type: "string" }
        },
        atomicSkillRootDocumentPaths: {
          type: "array",
          items: { type: "string" }
        },
        referenceImagePaths: {
          type: "array",
          items: { type: "string" }
        },
        experimentImagePaths: {
          type: "array",
          items: { type: "string" }
        },
        userMaterialPaths: {
          type: "array",
          items: { type: "string" }
        },
        finalPrompt: { type: "string" }
      }
    },
    reasoningSummary: { type: "string" },
    warnings: {
      type: "array",
      items: { type: "string" }
    }
  }
};

export const FIRST_PASS_RESPONSE_SCHEMA = SKILL_SELECTION_RESPONSE_SCHEMA;

export function validateFirstPassResponse(value) {
  return validateAgainstSchema(value, SKILL_SELECTION_RESPONSE_SCHEMA, "response");
}

function validateAgainstSchema(value, schema, pathLabel) {
  const errors = [];

  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return [`${pathLabel} must be an object`];
    }

    for (const key of schema.required || []) {
      if (!(key in value)) errors.push(`${pathLabel}.${key} is required`);
    }

    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!schema.properties?.[key]) errors.push(`${pathLabel}.${key} is not allowed`);
      }
    }

    for (const [key, childSchema] of Object.entries(schema.properties || {})) {
      if (key in value) errors.push(...validateAgainstSchema(value[key], childSchema, `${pathLabel}.${key}`));
    }
    return errors;
  }

  if (schema.type === "array") {
    if (!Array.isArray(value)) return [`${pathLabel} must be an array`];
    value.forEach((item, index) => {
      errors.push(...validateAgainstSchema(item, schema.items, `${pathLabel}[${index}]`));
    });
    return errors;
  }

  if (schema.type === "string" && typeof value !== "string") {
    return [`${pathLabel} must be a string`];
  }

  return errors;
}
