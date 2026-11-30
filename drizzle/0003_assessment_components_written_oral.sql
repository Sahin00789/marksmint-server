-- Migration 0003: Add WRITTEN and ORAL to assessment_component_type enum
ALTER TYPE "assessment_component_type" ADD VALUE IF NOT EXISTS 'WRITTEN';
ALTER TYPE "assessment_component_type" ADD VALUE IF NOT EXISTS 'ORAL';
