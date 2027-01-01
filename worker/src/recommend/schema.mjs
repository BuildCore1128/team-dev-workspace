export const RECOMMEND_SCHEMA = {
  "type": "object",
  "properties": {
    "status": {
      "type": "string",
      "enum": [
        "ok",
        "off_topic"
      ]
    },
    "language": {
      "type": "string",
      "enum": [
        "ja",
        "ko",
        "en",
        "zh",
        "other"
      ]
    },
    "understood": {
      "type": "object",
      "properties": {
        "ingredients": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string"
              },
              "name": {
                "type": "string"
              },
              "quote": {
                "type": "string"
              }
            },
            "required": [
              "id",
              "name",
              "quote"
            ],
            "additionalProperties": false
          }
        },
        "avoid": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "name": {
                "type": "string"
              },
              "quote": {
                "type": "string"
              }
            },
            "required": [
              "name",
              "quote"
            ],
            "additionalProperties": false
          }
        },
        "servings": {
          "type": "integer"
        },
        "maxMinutes": {
          "type": "integer"
        },
        "goals": {
          "type": "array",
          "items": {
            "type": "string",
            "enum": [
              "balanced",
              "low_sodium",
              "high_protein",
              "more_vegetables",
              "low_calorie",
              "low_sugar",
              "low_fat"
            ]
          }
        }
      },
      "required": [
        "ingredients",
        "avoid",
        "servings",
        "maxMinutes",
        "goals"
      ],
      "additionalProperties": false
    },
    "recipes": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "name": {
            "type": "string"
          },
          "summary": {
            "type": "string"
          },
          "minutes": {
            "type": "integer"
          },
          "difficulty": {
            "type": "string",
            "enum": [
              "easy",
              "normal",
              "hard"
            ]
          },
          "servings": {
            "type": "integer"
          },
          "ingredients": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "name": {
                  "type": "string"
                },
                "amount": {
                  "type": "string"
                },
                "kind": {
                  "type": "string",
                  "enum": [
                    "main",
                    "seasoning",
                    "optional"
                  ]
                },
                "ref": {
                  "type": "string"
                }
              },
              "required": [
                "name",
                "amount",
                "kind",
                "ref"
              ],
              "additionalProperties": false
            }
          },
          "steps": {
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          "healthNotes": {
            "type": "array",
            "items": {
              "type": "string"
            }
          }
        },
        "required": [
          "name",
          "summary",
          "minutes",
          "difficulty",
          "servings",
          "ingredients",
          "steps",
          "healthNotes"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "status",
    "language",
    "understood",
    "recipes"
  ],
  "additionalProperties": false
};
