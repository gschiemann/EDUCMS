package main

import (
	"embed"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
)

// The data directory holds one committed file (catalogue.json, hand-kept) and
// two things build.cjs generates from the repository at build time
// (envschema.json and docs/). A development build without the generated files
// still compiles and runs; the commands that need them say so.
//
//go:embed all:data
var dataFS embed.FS

type MoveVar struct {
	Name          string `json:"name"`
	Move          string `json:"move"` // carry | host | review | fixed | platform
	Critical      bool   `json:"critical"`
	SharedWithWeb bool   `json:"sharedWithWeb"`
	Generate      string `json:"generate"` // "hex32" when a fresh install may generate it
	Why           string `json:"why"`
	IfChanged     string `json:"ifChanged"`
}

type EgressHost struct {
	Host     string `json:"host"`
	Why      string `json:"why"`
	Required bool   `json:"required"`
}

type Catalogue struct {
	Current struct {
		API           string `json:"api"`
		Web           string `json:"web"`
		StorageHost   string `json:"storageHost"`
		PostgresMajor int    `json:"postgresMajor"`
	} `json:"current"`
	BootRequired    []string     `json:"bootRequired"`
	OutsideSchema   []string     `json:"outsideSchema"`
	DynamicPatterns []string     `json:"dynamicPatterns"`
	Vars            []MoveVar    `json:"vars"`
	Egress          []EgressHost `json:"egress"`

	byName  map[string]*MoveVar
	dynamic []*regexp.Regexp
}

// SchemaVar mirrors one entry of apps/api/src/config/env-schema.ts.
type SchemaVar struct {
	Name       string      `json:"name"`
	Type       string      `json:"type"`
	Default    interface{} `json:"default"`
	Purpose    string      `json:"purpose"`
	Note       string      `json:"note"`
	KillSwitch bool        `json:"killSwitch"`
	Retired    bool        `json:"retired"`
	Origin     string      `json:"origin"`
}

type EnvSchema struct {
	GeneratedFrom string      `json:"generatedFrom"`
	Commit        string      `json:"commit"`
	Vars          []SchemaVar `json:"vars"`
	DynamicCovers []string    `json:"dynamicCovers"`

	byName map[string]*SchemaVar
}

func loadCatalogue() (*Catalogue, error) {
	raw, err := dataFS.ReadFile("data/catalogue.json")
	if err != nil {
		return nil, fmt.Errorf("the move catalogue is missing from this build: %w", err)
	}
	return parseCatalogue(raw)
}

func parseCatalogue(raw []byte) (*Catalogue, error) {
	var c Catalogue
	if err := json.Unmarshal(raw, &c); err != nil {
		return nil, fmt.Errorf("catalogue.json does not parse: %w", err)
	}
	c.byName = make(map[string]*MoveVar, len(c.Vars))
	for i := range c.Vars {
		v := &c.Vars[i]
		if _, dup := c.byName[v.Name]; dup {
			return nil, fmt.Errorf("catalogue.json lists %s twice", v.Name)
		}
		c.byName[v.Name] = v
	}
	for _, p := range c.DynamicPatterns {
		re, err := regexp.Compile(p)
		if err != nil {
			return nil, fmt.Errorf("catalogue.json dynamic pattern %q: %w", p, err)
		}
		c.dynamic = append(c.dynamic, re)
	}
	return &c, nil
}

// loadSchema returns nil (and no error) when this build carries no schema.
func loadSchema() *EnvSchema {
	raw, err := dataFS.ReadFile("data/envschema.json")
	if err != nil {
		return nil
	}
	var s EnvSchema
	if json.Unmarshal(raw, &s) != nil {
		return nil
	}
	s.byName = make(map[string]*SchemaVar, len(s.Vars))
	for i := range s.Vars {
		s.byName[s.Vars[i].Name] = &s.Vars[i]
	}
	return &s
}

func (c *Catalogue) lookup(name string) *MoveVar { return c.byName[name] }

func (c *Catalogue) isDynamic(name string) bool {
	for _, re := range c.dynamic {
		if re.MatchString(name) {
			return true
		}
	}
	return false
}

func (c *Catalogue) isOutsideSchema(name string) bool {
	for _, n := range c.OutsideSchema {
		if n == name {
			return true
		}
	}
	return false
}

// known reports whether a variable name is one the product reads: declared in
// the schema, covered by a dynamic read, or deliberately outside the schema.
func known(c *Catalogue, s *EnvSchema, name string) bool {
	if c.lookup(name) != nil || c.isOutsideSchema(name) || c.isDynamic(name) {
		return true
	}
	if s == nil {
		return true // no schema in this build: cannot judge, so do not accuse
	}
	if _, ok := s.byName[name]; ok {
		return true
	}
	for _, n := range s.DynamicCovers {
		if n == name {
			return true
		}
	}
	return false
}

func (c *Catalogue) varsByMove(move string) []MoveVar {
	var out []MoveVar
	for _, v := range c.Vars {
		if v.Move == move {
			out = append(out, v)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Critical != out[j].Critical {
			return out[i].Critical
		}
		return false
	})
	return out
}
