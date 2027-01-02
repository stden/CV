Feature: Localized B2B consulting links and confidentiality guard in CV repository
  Visitors on every CV locale find matching creatorslab.ee B2B consulting links
  while automated confidentiality checks allow creatorslab.ee and block unapproved hosts.

  Scenario Outline: Localized CV homepages expose locale-matched B2B consulting links and Person.sameAs JSON-LD
    When I inspect built CV HTML file "<file>"
    Then the HTML document language is "<lang>"
    And the HTML contains at least 3 links to "<b2b_url>"
    And the Person JSON-LD sameAs includes "https://creatorslab.ee/stden"
    And the HTML omits legacy "tbcest.eu"

    Examples:
      | file          | lang | b2b_url                         |
      | index.html    | en   | https://creatorslab.ee/stden    |
      | ee/index.html | et   | https://creatorslab.ee/et/stden |
      | ru/index.html | ru   | https://creatorslab.ee/ru/stden |

  Scenario Outline: Localized CV variant subpages preserve locale-matched B2B consulting footer link
    When I inspect built CV HTML file "<file>"
    Then the HTML contains at least 1 link to "<b2b_url>"
    And the HTML omits legacy "tbcest.eu"

    Examples:
      | file               | b2b_url                         |
      | cv/index.html      | https://creatorslab.ee/stden    |
      | cv/ai-mcp.html     | https://creatorslab.ee/stden    |
      | ee/cv/index.html   | https://creatorslab.ee/et/stden |
      | ee/cv/ai-mcp.html  | https://creatorslab.ee/et/stden |
      | ru/cv/index.html   | https://creatorslab.ee/ru/stden |
      | ru/cv/ai-mcp.html  | https://creatorslab.ee/ru/stden |

  Scenario: Confidentiality scanner permits creatorslab.ee and rejects unapproved external hosts
    When I scan public snippet "<a href=\"https://creatorslab.ee/stden\">B2B Consulting</a>" with the confidentiality guard
    Then the confidentiality scan produces 0 failures
    When I scan public snippet "<a href=\"https://tbcest.eu/stden\">Legacy Link</a>" with the confidentiality guard
    Then the confidentiality scan produces a failure matching "unapproved external host \(tbcest\.eu\)"
